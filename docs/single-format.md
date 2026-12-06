# Dailies single format

Status: **accepted launch contract** (ADR-0010)

The single format releases a candidate against one judge: exact match, a
generic HTTP judge, a Rubrist evaluator, or a Promptfoo, DeepEval, or
Braintrust result file the team already has
([imported results](imported-results.md), ADR-0006). Its configuration is
`dailies/single-config/v1` and its report is `dailies/single-report/v1`. It
makes evidence scope and trust part of the release decision. Its Rubrist
evidence is the assessment receipt, `rubrist/assessment-receipt/v1`
(ADR-0008). It has no multi-criterion policy; that is the
[suite format](suite-format.md). A single report is never read as suite
evidence.

## Configuration contract

Release execution accepts only a strict configuration with
`"contract": "dailies/single-config/v1"` and `"schemaVersion": 1`.

The input declaration pins the exact JSONL bytes with a lowercase
`sha256:<64 hex>` digest. Dailies verifies that digest before candidate work.
Each non-empty JSONL line is a strict input object; unknown item keys are
rejected rather than silently discarded.
The declared scope contains:

- stable scope id;
- `regression_corpus`, `sealed_representative_evaluation`,
  `production_sample`, or `manual_review_set` kind;
- expected item count;
- collection procedure and applicable population; and
- either an inclusive ISO-8601 time range or an explicit `not_applicable`
  reason.

Trust policy lists the admissible classes. `verified` and `deterministic` are
the default. Listing `self_reported` requires a visible self-reported-evidence
override with a non-empty reason; an override without that class is also
invalid.
`production_sample` always requires a bounded, ordered time range.

`timeoutMs` (default 60000) bounds every candidate and judge call. The
optional `retry.maxAttempts` (1 to 5, default 2) is the number of attempts
per candidate call and per judge call, including the first. Only timeouts,
transport failures, HTTP 429, and HTTP 5xx are retried; a non-zero command
exit, an HTTP 4xx other than 429, and a malformed response are not. Between
attempts Dailies waits for the endpoint's `Retry-After` when it sends one,
and otherwise backs off exponentially from 100 ms; either wait is capped at
5 s. Each item's attempt ledger records every attempt.

## Availability and error model

`availability` declares how a candidate call that is still unavailable after
its last attempt (a timeout, a transport failure, HTTP 429, or HTTP 5xx)
counts (ADR-0012):

- `"candidate": "missing_evidence"` (the default): the item is missing. Its
  true result is unknown, so the decision counts it both ways and decides
  only if both agree.
- `"candidate": "product_failure"`: the item is a candidate execution
  failure, which blocks. Choose this when availability is part of what the
  release must prove.

A judge call that is still unavailable after its last attempt is always
missing. The optional `maxMissingFraction` (0 to 1, no default) makes the
decision `inconclusive` whenever a larger share of items is missing,
whatever the bounds say.

`errorModel` declares how far the judge's verdicts are trusted (ADR-0011):
`none` (the default: verdicts are taken as truth, and the report says so),
`declared` false-pass and false-fail rates, or `votes` with 3 or 5 judge
calls per item and a majority verdict. `declared` and `votes` require an HTTP
judge. The decision rule, its statistics, and the work order it computes are
specified in [`error-bounds-v1.md`](error-bounds-v1.md).

```json
{
  "availability": { "candidate": "missing_evidence", "maxMissingFraction": 0.05 },
  "errorModel": { "kind": "votes", "votesPerItem": 3 }
}
```

## Derived trust contract

Trust is derived from the integration path and cannot be supplied by a judge:

| Judge path | Trust class | Derivation |
| --- | --- | --- |
| Exact match | `deterministic` | `exact_match_v1` |
| Fully verified Rubrist receipt path | `verified` | `rubrist_receipt_v1` |
| Generic HTTP judge | `self_reported` | `http_judge_v1` |
| Imported Promptfoo results | `self_reported` | `promptfoo_results_v1` |
| Imported DeepEval test run | `self_reported` | `deepeval_test_run_v1` |
| Imported Braintrust experiment | `self_reported` | `braintrust_experiment_v1` |

Completed item evidence records the derived class. Candidate or judge errors
do not fabricate a trust class for evidence that was never completed.
Incomplete or invalid Rubrist evidence remains explicitly incomplete; it is not
silently downgraded to self-reported evidence.

The report-level trust summary has `status: complete` only when at least one
item has completed evidence. When no item was evaluated it records
`status: unavailable`, the configured derivation path, `admissible: false`,
and `reason: no_completed_evidence`; it does not claim the intended Rubrist path
actually produced verified evidence.

## Report contract

`report.json` has `"contract": "dailies/single-report/v1"`,
`"schemaVersion": 1`, `decision`, and no `verdict` field. It retains:

- the declared scope;
- verified exact-input artifact digest, byte length, and item count;
- the declared digest separately from the observed digest, which must match;
- expected, observed, and evaluated coverage;
- producer-supplied dataset revision, exposure, and review provenance, each
  explicitly `not_provided` for current integrations and Rubrist receipts;
- configured trust policy, achieved trust class when evidence completed (or
  explicit unavailability), derivation path, and admissibility; and
- an exact deterministic decision statement naming the scope kind, id, and
  input digest.

The statement bytes are:

```text
Decision <decision> for <scope-kind> scope <JSON-encoded-scope-id> over exact JSONL input <digest>.
```

An imported run also records `importedEvidence`: the import kind and
adapter version, the result file's path, digest, and byte length, the case
key, the selection, the outcome mapping, the case count, and
`candidateExecution: "producer_asserted"`. Its items carry no attempt ledgers,
because Dailies made no calls. See [imported results](imported-results.md).

The report also records `decisionBasis`: the decision rule
(`dailies/error-bounds/v1`), the precedence row that fired, the resolved
error model, the availability policy, the missing items, the bounds on the
true pass count and regressions, and any work order. Under the votes model
each item keeps every vote in `votes`. Validation recomputes the decision and
the basis from the items and the recorded configuration.

Complete but inadmissible evidence yields `inconclusive`. A candidate failure
attributed to the candidate is a Dailies-owned `block`; a protocol failure,
or a judge failure that is not an availability gap, is `inconclusive`.
Missing items decide only through the bounds. The precedence is ADR-0005 as
amended by ADR-0011 and ADR-0012; see
[`error-bounds-v1.md`](error-bounds-v1.md#precedence).

## Item outcomes

Each item's `outcome` is `pass`, `fail`, `abstain`, or `error`. Only a Rubrist
evaluator can abstain: its receipt states an abstention as a completed outcome
that neither passes nor fails. Dailies counts it as not passing (ADR-0009):

- the item has `pass: false` and completed, verified judge evidence;
- `totals.passed` excludes it, `totals.failed` includes it, and
  `totals.abstained` shows it separately;
- it counts as evaluated, so it does not lower evaluation coverage (the share
  of items with a completed result, unlike Rubrist's classified coverage); and
- it compares with a baseline label as a fail does: a regression against a
  `pass` baseline, a stable fail against a `fail` baseline.

The pass rate stays `passed / total`. A complete receipt yields an outcome for
every submitted item, and an incomplete one (a failure or a `not_attempted`
item) yields none: every submitted item becomes an `incomplete` judge error.

## Report inspection

`parseReportForInspection` dispatches on the report's `contract`. It returns a
single report or a suite report as distinct variants and never converts one
into the other. Any other contract, or none, is rejected with a contract
diagnostic. Reports written before the launch baseline are not readable
(ADR-0010).

Configuration that doesn't name `dailies/single-config/v1` or
`dailies/suite-config/v1` is rejected before execution.

Schema validation proves report consistency, not report authenticity: a
party that can rewrite the scope, trust policy, items, and decision
consistently can create a different internally valid report.

## Signed decision records

A report can be signed with an Ed25519 key (ADR-0013). `dailies sign`
writes a detached `dailies/decision-signature/v1` record over the exact bytes
of `report.json`, and `dailies verify` checks it against the public keys the
consumer trusts:

```bash
openssl genpkey -algorithm ed25519 -out dailies-signing.pem
openssl pkey -in dailies-signing.pem -pubout -out dailies-signing.pub.pem

dailies sign --report out/report.json --key dailies-signing.pem
#   writes out/report.signature.json; or set DAILIES_SIGNING_KEY to the PEM
dailies verify --report out/report.json --public-key dailies-signing.pub.pem
#   exit 0: verified; exit 1: not verified, with the reason; exit 2: an error
```

Dailies signs only a report that passes inspection, and never passes
`DAILIES_SIGNING_KEY` to a candidate command. A signature authenticates the
decision record, not the evidence in it: a signed `self_reported` report is
still self-reported, and provider evidence must be authenticated separately.
The same commands sign and verify suite reports.
