# Imported eval-platform results

Status: **accepted** (ADR-0006, option B). Single format only.

A team that already runs Promptfoo, DeepEval, or Braintrust can gate a release
on the result file that platform already wrote. Dailies does not run the
platform or the candidate. It reads one pinned local file, maps its cases onto
the declared JSONL scope by an exact key, and decides with the usual rule
(`dailies/error-bounds/v1`). The evidence is `self_reported` whatever the file
says. It is inadmissible unless the trust policy admits it with a visible
reason.

This is evidence intake, not comparator work. Dailies never runs a platform,
never puts two platforms' results side by side, and cannot support a
comparative claim. PLAN.md decision gate 5 is unchanged.

## Configuration

An imported run sets `candidate.type` and `judge.type` both to `imported`.
Either one without the other is refused.

```json
{
  "contract": "dailies/single-config/v1",
  "schemaVersion": 1,
  "inputs": { "type": "jsonl", "path": "cases.jsonl", "digest": "sha256:..." },
  "scope": { "id": "refunds", "kind": "regression_corpus", "expectedItems": 6, "...": "..." },
  "candidate": { "type": "imported" },
  "judge": {
    "type": "imported",
    "kind": "promptfoo-results",
    "path": "promptfoo-results.json",
    "digest": "sha256:...",
    "caseKey": "vars.id",
    "select": { "provider": "candidate", "prompt": "support-answer" },
    "outcome": { "kind": "platform_pass" }
  },
  "thresholds": { "minPassRate": 0.75, "maxRegressions": 1 },
  "trustPolicy": {
    "admissibleClasses": ["self_reported"],
    "selfReportedOverride": { "reason": "Why this team accepts platform-asserted results." }
  },
  "output": { "dir": "dailies-out" }
}
```

| Field | Meaning |
| --- | --- |
| `kind` | `promptfoo-results`, `deepeval-test-run`, or `braintrust-experiment`. |
| `path` | The result file, relative to the configuration file. |
| `digest` | SHA-256 of the exact file bytes. A mismatch stops the run before any decision. `dailies digest --config <path>` re-pins it with the corpus digest. |
| `caseKey` | A dot path into each platform case whose value equals a JSONL `id` exactly: a string, or an integer compared as its decimal string. |
| `select` | Promptfoo only. Keeps the results of one provider (label or id) and one prompt (label), for files that compare several. |
| `outcome` | How a case becomes a pass or a fail (below). |

`outcome` is one of:

- `{ "kind": "platform_pass" }`: the platform's own pass/fail decides. The
  platform's thresholds then act as release policy, and the report says so.
  Not available for Braintrust, which records scores and no pass bit.
- `{ "kind": "score_threshold", "metric": "<name>", "minScore": <n> }`: the
  case passes when the named score is at least `minScore`. `metric` is
  required for DeepEval (a metric name) and Braintrust (a scorer name). For
  Promptfoo it names a key of `namedScores`, and when omitted the overall
  `score` is used.

The `declared` error model applies to imported verdicts (ADR-0011). The
`votes` model does not, because Dailies cannot ask the platform again.

## What a run does

1. Verify the corpus digest, then read the result file and verify its digest.
2. Parse it with the adapter for `kind`. A file the adapter does not
   recognize stops the run.
3. Map every platform case onto the declared items, one to one by `caseKey`.
   The run stops before a decision when any case has no key, a key appears on
   more than one case, a declared item has no case, or a case is outside the
   declared scope. The message lists them all. Repeated runs (Promptfoo
   `repeat`, Braintrust trials) share a key and are refused: they need an
   ADR-0004 trial rule, which imports do not support yet.
4. Record each item's candidate output and verdict from its case. A case the
   platform marked as an error becomes an `incomplete` judge-stage error.
   Dailies cannot tell whether the candidate or the platform's checks failed,
   so the run is `inconclusive` (ADR-0005, row 1), never a block.
5. Decide with the regular rule and write `report.json` and `report.md`.

A refusal in steps 1 to 3 exits `2` and writes no report, the same exit
status as `inconclusive`. Nothing is decided on a file that does not describe
the declared scope.

## What the report records

- `judgeType: "imported"`.
- `trust`: class `self_reported`, derivation `promptfoo_results_v1`,
  `deepeval_test_run_v1`, or `braintrust_experiment_v1`. It is admissible only
  through `trustPolicy`.
- `importedEvidence`: `kind`, `adapter` (`dailies/import-<kind>/v1`), `path`,
  `digest`, `byteLength`, `caseKey`, `select` when set, `outcome`,
  `casesInFile` (after `select`), and `candidateExecution:
  "producer_asserted"`.
- Items with no candidate or judge attempt ledgers and no votes. Dailies made
  no calls, so it records none.

Report validation rejects an imported report that carries any ledger or vote,
records a platform error as anything but an incomplete judge error, uses
another trust derivation or adapter version, has a `casesInFile` different
from the item count, or (under `score_threshold`) records a pass that
disagrees with `score >= minScore`. A run that executed its candidate must
keep its candidate ledger and must not carry `importedEvidence`.

Signing a report (ADR-0013) attests who released on these bytes. It does not
make the imported evidence any more than `self_reported`.

## Field mappings

Each adapter was written against the platform's published package sources:
type definitions and serializers in the npm or PyPI package of the version
named below. No mapping was checked against a captured run, and the fixtures
in `fixtures/examples/imported/` were authored by hand from those sources.
Running the platforms in this repository's environment was not possible. Check
your own file against the mappings below before relying on an import. A
platform release can change these shapes without notice.

### `promptfoo-results` (`dailies/import-promptfoo-results/v1`)

Source: promptfoo 0.127.0 (`dist/src/index.d.cts`: `OutputFile`,
`EvaluateSummaryV3`, `EvaluateResult`, `GradingResult`, `ResultFailureReason`;
the evaluator's `applyGradingResult`). The file is what `promptfoo eval -o
results.json` writes.

| Dailies | Promptfoo |
| --- | --- |
| file accepted | `results.version` is `3` (`EvaluateSummaryV3`); any other version is refused |
| cases | `results.results[]`, after `select` on `provider.label` or `provider.id` and `prompt.label` |
| case key | `caseKey` path into the result, typically `vars.id` or `testCase.metadata.<field>` |
| candidate output | `response.output` (non-strings as JSON) |
| platform error | `failureReason` is `2` (`ERROR`); the message is `error` |
| `platform_pass` | `success`; the reason is `gradingResult.reason` |
| `score_threshold` | `namedScores[metric]`, or `score` when `metric` is omitted |

`error` is not an error signal on its own: promptfoo also writes the
assertion's reason into `error` when a check fails (`failureReason` `1`).

### `deepeval-test-run` (`dailies/import-deepeval-test-run/v1`)

Source: deepeval 4.3.7 (`deepeval/test_run/test_run.py`: `TestRun`;
`deepeval/test_run/api.py`: `LLMApiTestCase`; `MetricData`). The file is a
`TestRun` serialized by field alias with nulls excluded: `test_run_<time>.json`
in `DEEPEVAL_RESULTS_FOLDER`, or `.deepeval/.latest_run_full.json`. The
`.deepeval/.latest_test_run.json` form, which wraps the run under
`testRunData`, is also read. The file carries no schema version.

| Dailies | DeepEval |
| --- | --- |
| cases | `testCases[]`; a non-empty `conversationalTestCases` is refused |
| case key | `caseKey` path into the test case, typically `metadata.id` (golden metadata) or `name` |
| candidate output | `actualOutput` |
| platform error | any `metricsData[].error`; with `platform_pass`, also a missing `success` |
| `platform_pass` | the test case's `success` |
| `score_threshold` | `score` of the one `metricsData[]` entry whose `name` is `metric`; none or several is an error |

### `braintrust-experiment` (`dailies/import-braintrust-experiment/v1`)

Source: braintrust (TypeScript SDK) 4.0.0 (`dist/node/js/util/object.d.ts`:
`ExperimentEvent`, `OtherExperimentLogFields`). The file is the array of
experiment records that `experiment.fetchedData()` returns, written with
`JSON.stringify`. The file carries no schema version.

| Dailies | Braintrust |
| --- | --- |
| cases | root spans only: `is_root` true, or, when `is_root` is absent, `span_id` equal to `root_span_id`; child spans are skipped |
| case key | `caseKey` path into the record, typically `metadata.<field>` or `input.<field>` |
| candidate output | `output` (non-strings as JSON) |
| platform error | a non-empty `error` |
| `score_threshold` | `scores[metric]`; a missing or `null` score is an error |

## Example

`fixtures/examples/imported/` holds a six-case corpus and one result file
per platform, with a configuration for each. From the repository root after
`npm ci && npm run build`:

```sh
node dist/cli.js --config fixtures/examples/imported/promptfoo.config.json
node dist/cli.js --config fixtures/examples/imported/deepeval.config.json
node dist/cli.js --config fixtures/examples/imported/braintrust.config.json
```

Each promotes: five of six cases pass, with one regression and two
improvements against the corpus baseline. Delete the `trustPolicy` block to
see the default: complete but inadmissible `self_reported` evidence,
`inconclusive`.

## Not supported

- The suite format. Imports are single-criterion.
- Repeated runs and trials (no ADR-0004 trial rule for imports yet).
- DeepEval conversational test cases.
- Running the platform (ADR-0006 option C, deferred).
- `verified` third-party evidence (ADR-0006 option D, a future signed
  envelope contract).
