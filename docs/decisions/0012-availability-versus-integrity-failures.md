# ADR-0012: Availability failures are bounded missing evidence, not integrity failures

Status: **Proposed**

Date: 2026-12-06

## Context

ADR-0005 treats two different kinds of failure as one:

- **Integrity failures:** the evidence channel delivered something Dailies
  cannot trust: a malformed or contract-breaking response, an unsupported or
  tampered artifact, a digest mismatch, a swapped identity.
- **Availability failures:** the evidence never arrived: a timeout, a refused
  connection, HTTP 429 or 5xx after the last retry.

Row 1 makes both `inconclusive`. Row 2 makes any required candidate
execution failure `block` "when the failure is attributable to the candidate
rather than the evidence channel", but CURRENT code attributes every
candidate failure to the candidate, including a rate limit from the CI
account's API quota and a mistyped candidate URL.

The [seeded decision-correctness gate](../decision-correctness-v1.md) shows
the cost, with zero false promotions throughout:

| Scenario | Truth | CURRENT result |
| --- | --- | --- |
| Candidate HTTP 429 on 10% of attempts, default retry | promote | 10 of 20 runs `block` |
| Judge HTTP 503 on 5% of attempts, 200 items | promote | 6 of 20 runs `inconclusive`, all 6 already identified |
| Judge down for 70% of wrong items, regressed candidate | block | 20 of 20 runs `inconclusive`, all 20 already identified |

"Identified" means that counting every missing item as passing, and then as
failing, gives the same decision: the missing items could not have changed
the outcome. In a 1,000-item run, one refused candidate connection blocks the
release, and before this branch the report did not say why.

## Decision (proposed)

### 1. Separate the two kinds of failure

- An **integrity failure** keeps ADR-0005 row 1: `inconclusive`. Dailies
  cannot establish what evidence it received.
- An **availability failure** after the last retry is a **missing item**:
  the evidence is absent, not corrupt. The report records it as such, with
  its attempt ledger.

### 2. Missing items are bounded, not assumed

For a criterion with missing items and no integrity failure, Dailies
evaluates the policy twice over the declared corpus: once with every missing
item counted as failing (and as a regression where the baseline passed), and
once with every missing item counted as passing.

- If both give `promote`, the criterion promotes.
- If both give `block`, the criterion blocks.
- Otherwise it is `inconclusive`, with a work order naming the missing items
  (ADR-0011 §4).

Promotion requires the worst case to pass, so an evidence channel that fails
selectively on bad items cannot manufacture a `promote`. The bounds are
finite-population over the declared scope and make no claim beyond it
(ADR-0003). The policy may cap the missing fraction it accepts; above the
cap the criterion is `inconclusive` regardless of the bounds.

This amends ADR-0005 row 4 and charter principle 8: missing mandatory
evidence is `inconclusive` **unless the missing items cannot change the
decision**. No other criterion compensates for the missing items; the bound
uses only the criterion's own evidence.

### 3. Candidate availability is attributed by policy

Release policy declares how a candidate's availability failures count:

- `missing_evidence` (proposed default): HTTP 429, HTTP 5xx, and transport
  failures after the last retry are missing items, bounded as above;
- `product_failure`: they count as candidate failures and block (CURRENT
  behavior).

A non-zero command exit, a candidate HTTP 4xx other than 429, and a response
that breaks the candidate contract stay attributable to the candidate. A
timeout is attributable to the candidate when the policy declares a latency
limit, because a candidate that hangs may be the defect; otherwise it follows
the declared availability rule.

### 4. Reports name the rule

Each report keeps the precedence row that fired (now printed as
"Decided by"), the missing items, both bounds, and the attribution rule. A
reader can reproduce the decision from the report alone.

## Acceptance test

An implementation is acceptable when the seeded decision-correctness gate
shows:

- zero false promotions in every scenario, including a new one where the
  judge fails selectively on wrong items of a regressed candidate;
- no false blocks in the candidate-429 scenario under the default
  attribution;
- no `inconclusive` in runs the gate marks as identified; and
- the authored invariant gate updated to the new rows, with its other
  scenarios unchanged.

## Consequences

- Infrastructure noise stops deciding releases in both directions: it no
  longer blocks good changes, and it no longer stalls decisions the evidence
  already settles.
- `block` keeps meaning that the candidate, not the CI environment, failed.
- Evidence providers and release owners see exactly which items were
  missing, so re-running them is a targeted action, not a full rerun.
- The single and suite report contracts need missing-item and bound fields:
  a contract version change. The invariant gate's call-count and decision
  oracles for availability scenarios change.

## Open questions for founder review

1. Is `missing_evidence` the right default for candidate availability, or
   should a customer opt in?
2. What default cap on the missing fraction: none, or a declared value such
   as 5%?
3. Do timeouts need their own attribution rule separate from 429 and 5xx?
4. For the suite format, does a Rubrist operation that fails after its last
   retry count as availability (bounded) or as protocol integrity (row 1)?
