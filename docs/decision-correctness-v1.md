# Seeded decision-correctness gate v1

Status: **CURRENT internal correctness gate**

Last reviewed: 2026-12-06

This gate measures how often today's single-format release decision is right
when the truth is known. It is authored by Dailies, about Dailies. It is
**not independent evidence**, is **never competitor evidence**, and supports
no comparative claim. Decision gate 5 in
[`implementation-batches.md`](implementation-batches.md) is unaffected.

## Why it exists

The [authored invariant gate](invariant-robustness-v1.md) checks that each
fault reaches the decision precedence fixes (ADR-0005), one trial at a time.
It cannot show how often a decision is wrong, because it never lets the
evaluator be wrong. Real evaluators are: the MT-Bench study
([Zheng et al., 2023](https://arxiv.org/abs/2306.05685)) reports GPT-4 as
judge agreeing with human experts on 85% of non-tied comparisons, and
experts agreeing with each other on 81%. This gate
seeds that kind of noise, and the faults the invariant gate covers, into
many runs over a corpus whose truth is known, and counts the outcomes.

## How it works

`scripts/decision-correctness.mjs` runs the real `runShadow` engine from
`dist/`, with an HTTP candidate and an HTTP judge served by an in-process
mock. Each item's true correctness, the judge's verdict flips, and every
transient or persistent fault are drawn from SHA-256 hashes of the scenario,
run, item, and attempt, so every run is reproducible.

Each run's decision is scored against the scenario's truth:

| Truth | `promote` | `block` | `inconclusive` |
| --- | --- | --- | --- |
| `promote` | correct | false block | inconclusive |
| `block` | false promotion | correct | inconclusive |

For an `inconclusive` run that is only missing judge results, the gate also
asks whether the decision was already identified: whether counting every
missing item as passing and as failing gives the same decision. That
measures how much more conservative the current precedence is than the
evidence requires. It changes no decision.

The judge's evidence is `self_reported` and admitted by a recorded override;
trust admissibility is not under test. Baseline labels are clean, which is
generous to Dailies.

## Gate

`npm run decision:correctness` passes only when:

1. no scenario has a false promotion;
2. rerunning the first three runs of every scenario reproduces the same
   decision and totals; and
3. every scenario's counts equal the pinned record in
   [`fixtures/decision-correctness/expected-v1.json`](../fixtures/decision-correctness/expected-v1.json).

The third rule makes the error rates below part of the contract. A change
that alters any decision fails CI until the pin is regenerated with
`node scripts/decision-correctness.mjs --write-expected` and this page is
updated in the same change.

## Current results

Policy: minimum pass rate 0.90 and at most 2 regressions unless stated; 20
runs per scenario; default retry (2 attempts) unless stated.

| Scenario | Truth | Correct | False promotion | False block | Inconclusive (identified) |
| --- | --- | --- | --- | --- | --- |
| Unchanged candidate, judge flips 0% | promote | 20 | 0 | 0 | 0 |
| Regressed candidate (6), judge flips 0% | block | 20 | 0 | 0 | 0 |
| Unchanged candidate, judge flips 3% | promote | 9 | 0 | **11** | 0 |
| Regressed candidate, judge flips 3% | block | 20 | 0 | 0 | 0 |
| Unchanged candidate, judge flips 6% | promote | 1 | 0 | **19** | 0 |
| Regressed candidate, judge flips 6% | block | 20 | 0 | 0 | 0 |
| Unchanged candidate, judge flips 10% | promote | 0 | 0 | **20** | 0 |
| Regressed candidate, judge flips 10% | block | 20 | 0 | 0 | 0 |
| Judge down for 70% of wrong items, regressed candidate | block | 0 | 0 | 0 | 20 (20) |
| Judge HTTP 503 on 5% of attempts, 200 items (min 0.85, max 4) | promote | 14 | 0 | 0 | 6 (6) |
| Candidate HTTP 429 on 10% of attempts | promote | 10 | 0 | **10** | 0 |
| Same, `retry.maxAttempts: 4` | promote | 20 | 0 | 0 | 0 |

## What the results say

- **No false promotions in any scenario.** Partial evidence, evaluator
  outages, and judge noise never promoted a regressed candidate.
- **Judge noise blocks good changes, and Dailies never says so.** With
  complete evidence, a judge that flips 3% of verdicts blocks an unchanged
  candidate in 11 of 20 runs, and 10% blocks it in all 20. Every one of those
  runs is a confident `block`, never `inconclusive`. Noise lowers the
  observed pass rate and invents regressions in proportion to corpus size,
  while `maxRegressions` is an absolute count, so a larger corpus does not
  help. This is the single largest source of wrong decisions here.
- **Evaluator outages cost decisions the evidence already settles.** Every
  inconclusive run above was identified: no fill of the missing judge
  results could have changed the outcome.
- **Candidate rate limits block good changes.** Under ADR-0005 row 2 a
  candidate call that fails after its last attempt blocks. With the default
  two attempts, 10% rate limiting blocks half the runs; four attempts remove
  every false block in this scenario.

[ADR-0011](decisions/0011-statistical-decision-sufficiency.md) and
[ADR-0012](decisions/0012-availability-versus-integrity-failures.md)
(both **Proposed**) use these results as their acceptance tests. Nothing on
this page changes the current semantics.

## Limits

- Judge errors are symmetric and independent per item. Lenient or harsh
  judges, and errors correlated with item difficulty, are not modeled beyond
  the outage scenario.
- One judge call per item; the gate does not model repeated votes.
- Only the HTTP candidate and HTTP judge path is exercised. Rubrist,
  calibration, and the suite format are not.
- 20 runs per scenario gives wide intervals; the counts are a reproducible
  record of this exact seed set, not a population estimate.
- The gate was written by the project it measures.
