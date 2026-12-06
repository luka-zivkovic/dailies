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

For an `inconclusive` run that is only missing evidence, with no error model
declared, the gate also asks whether the decision was already identified:
whether counting every missing item as passing and as failing gives the same
decision. The gate computes this by plain counting, independently of the
engine. ADR-0012 requires the count to be zero: a decision the evidence
already settles must not be left `inconclusive`.

Scenarios that declare an error model (ADR-0011) run the same corpus and
noise. With `votes`, Dailies calls the judge K times per item and each call
flips independently with the stated probability; with `declared`, the
scenario declares the judge's true flip rate.

The judge's evidence is `self_reported` and admitted by a recorded override;
trust admissibility is not under test. Baseline labels are clean, which is
generous to Dailies.

## Gate

`npm run decision:correctness` passes only when:

1. no scenario has a false promotion;
2. rerunning the first three runs of every scenario reproduces the same
   decision, totals, and decision basis;
3. the ADR-0011 and ADR-0012 acceptance checks pass:
   - at most 5% false blocks in every judge-noise scenario up to 6% noise
     that declares 3 or more votes;
   - no false blocks in the candidate-429 scenarios under the default
     availability attribution; and
   - no `inconclusive` run that the gate marks as identified; and
4. every scenario's counts, rules, and work orders equal the pinned record in
   [`fixtures/decision-correctness/expected-v1.json`](../fixtures/decision-correctness/expected-v1.json).

The fourth rule makes the error rates below part of the contract. A change
that alters any decision fails CI until the pin is regenerated with
`node scripts/decision-correctness.mjs --write-expected` and this page is
updated in the same change.

## Current results

Policy: minimum pass rate 0.90 and at most 2 regressions unless stated; 20
runs per scenario; default retry (2 attempts) and the default availability
attribution (`missing_evidence`) unless stated. Decision rule
`dailies/error-bounds/v1` ([error-bounds-v1.md](error-bounds-v1.md)).

### Judge noise, no error model (the default, `errorModel: none`)

| Scenario | Truth | Correct | False promotion | False block | Inconclusive |
| --- | --- | --- | --- | --- | --- |
| Unchanged candidate, judge flips 0% | promote | 20 | 0 | 0 | 0 |
| Regressed candidate (6), judge flips 0% | block | 20 | 0 | 0 | 0 |
| Unchanged candidate, judge flips 3% | promote | 9 | 0 | **11** | 0 |
| Regressed candidate, judge flips 3% | block | 20 | 0 | 0 | 0 |
| Unchanged candidate, judge flips 6% | promote | 1 | 0 | **19** | 0 |
| Regressed candidate, judge flips 6% | block | 20 | 0 | 0 | 0 |
| Unchanged candidate, judge flips 10% | promote | 0 | 0 | **20** | 0 |
| Regressed candidate, judge flips 10% | block | 20 | 0 | 0 | 0 |

### Judge noise with a declared error model (ADR-0011)

| Scenario | Truth | Correct | False promotion | False block | Inconclusive | Work orders |
| --- | --- | --- | --- | --- | --- | --- |
| 3 votes, flips 0%, unchanged | promote | 20 | 0 | 0 | 0 | none |
| 3 votes, flips 0%, regressed | block | 20 | 0 | 0 | 0 | none |
| 3 votes, flips 3%, unchanged | promote | 19 | 0 | 0 | 1 | 1 reduce error (more than 5 votes needed) |
| 3 votes, flips 3%, regressed | block | 17 | 0 | 0 | 3 | 3 reduce error (5 votes) |
| 3 votes, flips 6%, unchanged | promote | 13 | 0 | 0 | 7 | 7 reduce error (more than 5 votes needed) |
| 3 votes, flips 6%, regressed | block | 7 | 0 | 0 | 13 | 12 reduce error (5 votes), 1 (more than 5) |
| 3 votes, flips 10%, unchanged | promote | 5 | 0 | 0 | 15 | 2 reduce error (5 votes), 13 (more than 5) |
| 3 votes, flips 10%, regressed | block | 0 | 0 | 0 | 20 | 12 reduce error (5 votes), 8 (more than 5) |
| 5 votes, flips 6%, unchanged | promote | 20 | 0 | 0 | 0 | none |
| 5 votes, flips 6%, regressed | block | 20 | 0 | 0 | 0 | none |
| 5 votes, flips 10%, unchanged | promote | 18 | 0 | 0 | 2 | 2 reduce error (more than 5 votes needed) |
| 5 votes, flips 10%, regressed | block | 14 | 0 | 0 | 6 | 6 reduce error (more than 5 votes needed) |
| Declared 3% error rates, flips 3%, unchanged | promote | 7 | 0 | 0 | 13 | 3 reduce error (3 votes), 10 (5 votes) |
| Declared 3% error rates, flips 3%, regressed | block | 7 | 0 | 0 | 13 | 13 reduce error (3 votes) |

### Evaluator and candidate availability (ADR-0012)

| Scenario | Truth | Correct | False promotion | False block | Inconclusive (identified) |
| --- | --- | --- | --- | --- | --- |
| Judge down for 70% of wrong items, regressed candidate | block | 20 | 0 | 0 | 0 (0) |
| Judge HTTP 503 on 5% of attempts, 200 items (min 0.85, max 4) | promote | 20 | 0 | 0 | 0 (0) |
| Candidate HTTP 429 on 10% of attempts | promote | 19 | 0 | 0 | 1 (0) |
| Same, `retry.maxAttempts: 4` | promote | 20 | 0 | 0 | 0 (0) |
| Same as the first 429 row, `availability.candidate: product_failure` | promote | 8 | 0 | **12** | 0 |

The one `inconclusive` candidate-429 run had enough missing items that they
could change the decision; its report carries a `rerun_missing_items` work
order naming them.

## What the results say

- **No false promotions in any scenario.** Partial evidence, evaluator
  outages, judge noise, and declared error models never promoted a regressed
  candidate.
- **Without an error model, judge noise still blocks good changes.** The
  default `errorModel: none` takes verdicts as truth, and the report says so.
  A judge that flips 3% of verdicts blocks an unchanged candidate in 11 of 20
  runs, and 10% blocks it in all 20. Noise lowers the observed pass rate and
  invents regressions in proportion to corpus size, while `maxRegressions` is
  an absolute count, so a larger corpus does not help.
- **Declaring an error model removes those false blocks and prices them as
  `inconclusive`.** With 3 votes per item no run is a false block at any
  noise level here; at 6% noise 7 of 20 unchanged runs and 13 of 20
  regressed runs are `inconclusive`, each with a work order. With 5 votes,
  every run at 6% noise decides correctly. A single verdict per item with
  declared 3% rates is `inconclusive` in 13 of 20 runs: on 100 items, one
  noisy verdict each cannot separate a 92% candidate from a 90% threshold
  with 95% confidence.
- **Evaluator outages no longer cost decisions the evidence settles.** The
  outage and transient-503 scenarios, formerly 20 and 6 `inconclusive` runs
  that were all identified, now decide correctly in every run.
- **Candidate rate limits no longer block good changes by default.** Under
  `missing_evidence` the 429 scenario has no false block. The
  `product_failure` attribution restores the old behavior for customers who
  want availability to count against the candidate, and the table shows its
  cost.

## Limits

- Judge errors are symmetric and independent per item and per vote. Lenient
  or harsh judges, and errors correlated with item difficulty, are not
  modeled beyond the outage scenario; ADR-0011 declares correlated errors a
  v1 limitation.
- The vote error bound comes from the share of split items. A judge whose
  votes agree but are wrong together, such as one with temperature 0, shows
  no splits and gets a near-zero bound; the gate's mock does not model that.
- Only the HTTP candidate and HTTP judge path is exercised. Rubrist,
  calibration, and the suite format are not.
- 20 runs per scenario gives wide intervals; the counts are a reproducible
  record of this exact seed set, not a population estimate.
- The gate was written by the project it measures.
