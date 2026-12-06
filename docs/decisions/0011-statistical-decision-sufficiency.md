# ADR-0011: Evidence sufficiency accounts for evaluator error

Status: **Accepted**

Date: 2026-12-06

Decision owner: Luka Živković (founder).

## Context

The charter says Dailies decides "whether the available evidence is
sufficient to decide". CURRENT Dailies reads sufficiency as completeness plus
admissibility: once every item has an admissible verdict, ADR-0005 row 5
applies the customer's thresholds to the observed verdicts as if the
evaluator never erred.

Evaluators do err. The MT-Bench study
([Zheng et al., 2023](https://arxiv.org/abs/2306.05685)) reports GPT-4 as
judge agreeing with human experts on 85% of non-tied comparisons, and experts
agreeing with each other on 81%. The
[seeded decision-correctness gate](../decision-correctness-v1.md) measures
what that does to today's decisions on a 100-item corpus whose truth is
known, with an unchanged candidate at a 92% true pass rate and a policy of at
least 90% passing and at most 2 regressions:

| Judge flips | False blocks of the unchanged candidate | `inconclusive` |
| --- | --- | --- |
| 0% | 0 of 20 | 0 |
| 3% | 11 of 20 | 0 |
| 6% | 19 of 20 | 0 |
| 10% | 20 of 20 | 0 |

No run promoted a regressed candidate. But every wrong decision was a
confident `block`. Two mechanisms produce them:

- noise moves observed outcomes toward 50%, so a candidate above the pass-rate
  threshold is observed below it; and
- each flipped verdict on a baseline-pass item is a new "regression", so
  observed regressions grow with corpus size while `maxRegressions` is an
  absolute count. A larger corpus makes this worse, not better.

The accepted ADRs already point at the fix without fixing it:

- ADR-0004 requires repeated trials to declare "a worst case, quantile,
  confidence bound, stability requirement, or another versioned rule".
- `rubrist/binary-calibration/v1` artifacts carry an evaluator's truth-pass
  and truth-fail recall with Wilson intervals. CURRENT Dailies uses them only
  to admit evidence, never to interpret it.
- ADR-0003 bounds every claim to the declared scope. The declared corpus is
  the population, so the uncertainty here is measurement error on known
  items, not sampling error, and accounting for it makes no claim beyond the
  scope.

## Decision

The founder accepted this ADR on 2026-12-06 with the recommended answer to
each review question. In the founder's words: "For needs your decision, go
with recommended". The answers, and the implementation choices derived from
them, are recorded under [Founder decision](#founder-decision) below. The
text from here to that section is the proposal as accepted.

### 1. Sufficiency includes evaluator error

Evidence is sufficient for a criterion only when the customer's policy gives
the same outcome for every true result consistent with the observed verdicts
and the criterion's declared error model. Otherwise the criterion is
`inconclusive` for a new, named reason: the evidence is complete and
admissible but **insufficient to decide**.

This inserts one row into the ADR-0005 truth table, between rows 4 and 5:

| Required evidence condition | Candidate execution failure | Complete admissible block | Decision |
| --- | --- | --- | --- |
| Complete and admissible, outcome not identified under the error model | no | no | `inconclusive` |

Row 3's "complete admissible blocking assessment" then means a block that is
identified under the error model. A block that holds only if the evaluator
was right on every item is not yet known.

### 2. Error models, by trust

Each criterion's policy declares one error model. The report records which
model was used and its trust class:

1. **Calibrated.** A verified `rubrist/binary-calibration/v1` artifact for
   the same evaluator identity. Dailies uses the conservative end of each
   recall's interval. This is the only model that measures the evaluator
   against truth.
2. **Repeated votes.** The policy asks for K independent verdicts per item
   (K odd, at most 5), and the item outcome is the majority. Vote
   disagreement bounds the evaluator's random error but not its systematic
   bias: agreement is not calibration. The report says so.
3. **Declared.** The customer states assumed error rates. They are
   `self_reported`, shown in the report, and admissible only under the same
   override rule as self-reported evidence (ADR-0001).
4. **None.** CURRENT behavior: the evaluator is assumed error-free. Reports
   say so explicitly ("assumes an error-free evaluator") instead of leaving
   the assumption implicit.

### 3. The identification rule is versioned

The arithmetic is fixed in a versioned rule document (for example
`dailies/error-bounds/v1`) before runtime work, not in this ADR. The rule
bounds the true pass count and true regression count on the declared corpus,
promotes only if every value in the bounds satisfies the policy, blocks only
if every value violates it, and is otherwise `inconclusive`. It is
finite-population and makes no inference beyond the scope.

### 4. Every `inconclusive` names how to resolve it

An `inconclusive` from this row, or from missing evidence (row 4), carries
the cheapest additional evidence that would identify the outcome under the
same rule: for example "2 more votes on these 12 items" or "re-judge these 4
items". The work order is computed, not advised, and the report states the
outcome each resolution would make reachable. This keeps `inconclusive`
actionable, so release owners resolve it instead of overriding it.

## Evidence and acceptance test

An offline prototype of the rule, run on the be-ambitious analysis's own
seeded runs (`docs/analysis/2026-12-05/`), was wrong in 0–5% of runs at up to 6%
judge noise and in 12.5% at 10%. It paid for that in `inconclusive`: 28–88%
of runs in the noisy scenarios with one verdict per item. A majority of 3
votes cut the CURRENT rule's false blocks at 6% noise from 93% to 9%, and 5
votes to 0%, assuming independent errors. These numbers come from an
interested party's prototype. They motivate the decision; they do not
validate it.

An implementation is acceptable when the seeded decision-correctness gate,
extended with the error-model scenarios, shows:

- zero false promotions in every scenario;
- at most 5% false blocks in every judge-noise scenario up to 6% noise when
  a calibrated or 3-vote model is declared; and
- `inconclusive` rates and work orders recorded in the pinned table, not
  hidden.

## Consequences

- Dailies' central promise becomes measurable: a decision of record carries
  the error model under which it holds.
- `inconclusive` becomes more common where evidence is thin. That is the
  honest cost of noisy evaluators, and the work order says what to buy.
- The single and suite report contracts need new fields for the error model,
  the bounds, and the work order: a contract version change.
- Repeated votes multiply evaluator cost by K for the criteria that declare
  them.
- ADR-0004's repeated-trial rule gets its first concrete form; ADR-0005 gains
  a row.

## Founder decision

Answers to the review questions, as recommended and accepted on 2026-12-06:

1. **The default stays `none`, stated.** A criterion without an error model
   decides on its observed verdicts as before, and the report records
   `errorModel: { "kind": "none" }` and says the decision assumes an
   error-free evaluator. A tolerance-based restriction on blocking is not
   adopted: the decision-correctness gate publishes what `none` costs, and
   the customer chooses.
2. **The calibrated model is deferred to the suite format.** Calibration
   artifacts bind an evaluator identity there, and the single format has no
   calibration input. When built, the calibrated model uses the
   conservative end of each recall's interval at the artifact's own interval
   level. Until then the single format offers `none`, `declared`, and
   `votes`.
3. **Dailies executes the votes for HTTP judges.** It calls the judge K times
   per item (K is 3 or 5), records every vote, and takes the majority. For a
   Rubrist evaluator, repeated trials remain the evidence provider's job
   (ADR-0002).
4. **Correlated and difficulty-dependent errors are a declared v1
   limitation.** The votes model assumes independent votes, and the rule
   document and reports say that agreement is not calibration.

Implementation choices derived from the decision, recorded so they can be
revisited:

- **Scope.** The rule is implemented in the single format only. The suite
  format's precedence is unchanged; extending the rule to it, with the
  calibrated model, is TARGET work.
- **Contract.** `dailies/single-config/v1` gains `errorModel` and
  `dailies/single-report/v1` gains `decisionBasis` and per-item `votes`.
  Neither contract has been published (they first ship in 0.5.0), so the
  fields are added to v1 in place rather than as a version change.
- **Rule.** [`dailies/error-bounds/v1`](../error-bounds-v1.md) uses a
  two-sided 95% normal interval with a continuity correction for the
  consistent true counts, and a Wilson upper bound on the share of split
  items for the vote error. The bounds always contain the observed counts,
  so an error model can make a decision `inconclusive` but never reverse it.
- **Acceptance.** The seeded decision-correctness gate checks this ADR's
  acceptance test on every run. As accepted: zero false promotions in all 27
  scenarios, zero false blocks with 3 votes at up to 10% noise, and the
  `inconclusive` rates and work orders pinned and published in
  [`decision-correctness-v1.md`](../decision-correctness-v1.md).
