# Decision rule `dailies/error-bounds/v1`

Status: **CURRENT single-format decision rule** (ADR-0011, ADR-0012)

Last reviewed: 2026-12-06

This page specifies how a single-format report reaches `promote`, `block`, or
`inconclusive` once the integrity and attribution rows of ADR-0005 have
passed. Every `dailies/single-report/v1` report names the rule in
`decisionBasis.boundsRule` and records every input it used, so a reader can
recompute the decision from the report alone. `parseReportForInspection`
does exactly that and rejects a report whose recorded basis differs.

The rule decides only when the policy outcome holds **for every true result
consistent with the evidence**. The declared corpus is the population
(ADR-0003); nothing here samples or extrapolates beyond it.

## Precedence

The rule is the last row of the precedence in ADR-0005, as amended by
ADR-0011 and ADR-0012. The first row that applies decides:

| Row | Condition | Decision | `decisionBasis.precedence` |
| --- | --- | --- | --- |
| 1 | A protocol failure at any stage, or a judge failure that is not an availability gap | `inconclusive` | `evaluator_or_protocol_failure` |
| 2 | A candidate failure attributed to the candidate | `block` | `candidate_execution_failure` |
| 3 | No item was judged | `inconclusive` | `incomplete_evaluation` |
| 4 | The evidence's trust class is not admitted | `inconclusive` | `evidence_not_admissible` |
| 5 | Missing items exceed `availability.maxMissingFraction` | `inconclusive` | `incomplete_evaluation` |
| 6 | This rule | see below | see below |

An **availability failure** is an item whose final attempt was still
retryable: a timeout, a transport failure, HTTP 429, or HTTP 5xx after the
last retry. Such an item is **missing**: its true result is unknown, not
failed. A judge availability failure is always missing. A candidate
availability failure is missing under `availability.candidate:
missing_evidence` (the default), and is a candidate failure (row 2) under
`product_failure`. A non-zero command exit, an HTTP 4xx other than 429, and a
response that breaks the candidate or judge contract are not availability
failures; they stay rows 1 and 2 as before.

## The bounds

Let n be the corpus size, J the judged items, and M the missing items.

**Missing items.** A missing item may truly pass or fail, so it widens the
pass count by one upward and, if its baseline label is `pass`, the
regressions by one upward.

**Evaluator error.** Under an error model, a verdict may be wrong. A truly
passing item is judged pass with probability s = 1 − falseFailRate, and a
truly failing item is judged pass with probability 1 − t = falsePassRate,
independently. A true pass count P among J judged items is **consistent**
with O observed passes when

```text
|O − μ(P)| ≤ z·σ(P) + 0.5
μ(P)  = s·P + (1 − t)·(J − P)
σ²(P) = P·s·(1 − s) + (J − P)·t·(1 − t)
z     = 1.959963984540054   (two-sided 95%)
```

The 0.5 is a continuity correction. The consistent counts form the interval
[P_min, P_max], which is then widened to contain O itself. Widening to O
means **an error model can turn a decision into `inconclusive` but can never
reverse it**: declaring large error rates cannot explain failures away into a
promotion. If no count is consistent, the model contradicts the evidence and
the decision is `inconclusive` with precedence `insufficient_to_decide`.

The same computation over the judged items with a `pass` baseline label
bounds the true baseline passes B, and so the regressions:

```text
passCount   = [P_min, P_max + M]
regressions = [Jb − B_max, Jb − B_min + Mb]
```

where Jb counts the judged baseline-pass items and Mb the missing ones.
Under `errorModel: none` the verdicts are taken as truth, so P_min = P_max = O
and only missing items widen the bounds.

## The decision

- `promote` (`policy_satisfied`) when the worst case passes:
  passCount.min / n ≥ minPassRate and regressions.max ≤ maxRegressions.
- `block` (`policy_violation`) when the best case fails:
  passCount.max / n < minPassRate or regressions.min > maxRegressions.
- Otherwise `inconclusive`: `incomplete_evaluation` when any item is missing,
  else `insufficient_to_decide`.

With no error model and no missing items, this is exactly the decision
Dailies made before the rule existed.

## Error models

`errorModel` in `dailies/single-config/v1` declares one of:

| Kind | Configuration | What it asserts |
| --- | --- | --- |
| `none` (default) | `{ "kind": "none" }` | Verdicts are taken as truth. The report states this. |
| `declared` | `{ "kind": "declared", "falsePassRate": r1, "falseFailRate": r2 }`, each in [0, 0.5) | The judge's error rates, as the customer asserts them. Recorded with `trustClass: self_reported` (ADR-0001). |
| `votes` | `{ "kind": "votes", "votesPerItem": 3 }` or `5` | Dailies calls the judge K times per item and takes the majority. |

`declared` and `votes` require `judge.type: http`. Exact match is
deterministic; a Rubrist evaluator's repeated trials are its own concern.

### Votes

Dailies runs the K votes for each item one after another; each vote has its
own retry ledger in the item's `votes`. The item's verdict is the majority,
with score `passVotes / K`. If a vote fails after its last attempt, the item
is a judge error that keeps the votes already completed; whether it is
missing or an integrity failure follows the rules above.

The rule bounds one vote's error rate f from vote disagreement. With
independent errors, K votes split with probability 1 − f^K − (1 − f)^K, which
rises on [0, 0.5]. Dailies takes the upper end of the two-sided 95% Wilson
interval for the share of voted items whose votes split, and inverts it to
`voteErrorRateUpper`. The majority's error is then bounded by

```text
majorityErrorRateUpper = Σ_{w > K/2} C(K, w) · f^w · (1 − f)^(K − w)
```

used as both falsePassRate and falseFailRate. Both values are rounded up to
six decimals so the recorded rates are exactly the rates used. With few voted
items the Wilson interval is wide, and the bound can reach 0.5, which makes
any decision `inconclusive`.

**Agreement is not calibration.** Votes that agree because they share a
mistake, such as a temperature-0 judge or errors correlated with item
difficulty, show no splits and get a small bound. The votes model is only as
sound as the independence of its votes. Correlated errors are a declared
limitation of v1 (ADR-0011, question 4). Use a judge with nonzero sampling
temperature, and prefer a calibrated model when one becomes available.

## Work orders

An `inconclusive` decision from this rule carries a computed work order in
`decisionBasis.workOrder`:

| Action | When | Fields |
| --- | --- | --- |
| `rerun_missing_items` | Items are missing | `itemIds`; `reachable`: the decisions a rerun can produce, from all-pass to all-fail, judged under the same error rates |
| `reduce_evaluator_error` | Nothing is missing and an error model is declared | `maxErrorRate`: the largest symmetric error rate (to six decimals) at which this evidence would decide; `suggestedVotesPerItem`: the smallest panel up to 5 projected to reach it, or null; `reachable`: the decision the evidence gives with error-free verdicts |

Work orders are computed, not advised.

## Recorded basis

`decisionBasis` in the report holds `boundsRule`, `confidence` (0.95),
`precedence`, the resolved `errorModel` (with the derived vote bounds),
`availability` (`candidate`, `maxMissingFraction` or null), `missingItems`,
`bounds` (null when an earlier row decided or the model contradicts the
evidence), and `workOrder`. Report validation recomputes all of it from the
items, thresholds, trust, and the recorded configuration.

Validation proves consistency, not authenticity: the recorded configuration
(the thresholds, error model, and availability policy) is the producer's
statement. A consumer that must know the report is the one a trusted
producer wrote needs a signed decision record.

## Measured behavior

The [seeded decision-correctness gate](decision-correctness-v1.md) measures
this rule against known truth: zero false promotions in every scenario, zero
false blocks with 3 or 5 votes up to 10% judge noise, and the `inconclusive`
rate each model pays. It is authored evidence about Dailies, by Dailies.

## Versioning

Any change to the precedence, the interval, the confidence, the vote bound,
or the work-order computation is a new rule id, not an edit to this one.
