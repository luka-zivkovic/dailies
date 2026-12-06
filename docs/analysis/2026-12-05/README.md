# Analysis of 2026-12-05

> **Dated analysis, not product authority.** These reports were written on
> 2026-12-05 for an internal review of what Dailies could become. `PRODUCT.md`
> and accepted ADRs define product intent (`AGENTS.md`). Nothing here approves
> a Proposed ADR, and nothing here supports a comparative claim against a named
> tool while decision gate 5 is open (`PLAN.md`).

Three independent agents wrote these reports. Each labels its product claims
**TARGET**, **CURRENT** or **ASSUMPTION**.

| Report | Question | Method |
|---|---|---|
| [`audit.md`](audit.md) | What does Dailies actually do today, and where does it break? | Read the docs in `AGENTS.md` order, then source and tests; ran the published and main CLIs on realistic configs |
| [`market.md`](market.md) | Which category is Dailies in, who could ship its differentiators, and what is white space? | Web research with dated sources, December 2026 |
| [`be-ambitious.md`](be-ambitious.md) | What would make Dailies best in its category, and does today's rule hold up against seeded truth? | Seeded-truth experiment on the real CLI, forensic re-derivation, tamper probes. Redacted of comparator runs |

## Synthesis

**Category (ASSUMPTION).** Dailies fits best as *AI change control*: the
decision of record for a change to an AI system, readable by the release
owner, a second line, and an auditor. Tri-state outcomes, thresholds, CI
gating, and "evaluator error is not product failure" are already incumbent
practice or published guidance (`market.md` §1–2, D), so they are table
stakes, not the moat.

**What "best in category" would require (ASSUMPTION, ranked):**

1. **Decisions with a known error rate.** A gate that publishes how often it
   promotes or blocks wrongly against seeded truth, and pins that rate in CI.
   CURRENT on this branch: `npm run decision:correctness`
   ([`../../decision-correctness-v1.md`](../../decision-correctness-v1.md)).
2. **Sufficiency that accounts for evaluator error.** Today a complete run
   with a slightly noisy judge blocks a good candidate most of the time
   (`be-ambitious.md`, main table). Proposed in
   [ADR-0011](../../decisions/0011-statistical-decision-sufficiency.md).
3. **Availability gaps are not integrity failures.** A rate-limited candidate
   or a transient judge 503 should not read as a product failure or stall the
   release. Proposed in
   [ADR-0012](../../decisions/0012-availability-versus-integrity-failures.md).
4. **Inconclusive as a work order.** Each inconclusive names the cheapest
   evidence that would resolve it (rerun items, more votes, more cases,
   calibrate the judge). Sketched in ADR-0011; unproven with users.
5. **A record that can be verified.** A forged, internally consistent
   `self_reported` single report passes `parseReportForInspection` today
   (`be-ambitious.md`, forensic audit). Signing the decision would need its
   own ADR; nothing on this branch changes it.
6. **Neutral intake.** Bring evidence from any eval platform through a
   documented contract. CURRENT on this branch:
   [`../../http-contracts.md`](../../http-contracts.md).

## Errata (as of the branch that adds this folder)

- **Retry-After.** One working summary said Dailies ignores `Retry-After`. It
  does not: `src/errors.ts` parses it and `src/retry.ts` waits for it, capped
  at 5 s. What was missing was a
  configurable attempt budget; single-format configs now accept
  `retry.maxAttempts` (default unchanged at 2).
- **Fixed after these reports were written**, on the same branch:
  - The Action no longer downgrades a run or configuration error to a warning
    when `fail-on-inconclusive` is false (`audit.md` 2i, friction 10).
  - zod moved to 4.x for GHSA-mrhx-c7xc-m3w5 (`audit.md` §0); this supersedes
    the open zod Dependabot PR. Dev-only advisories remain with their
    Dependabot PRs.
  - Single reports name the precedence rule that decided them (friction 5).
  - Validation errors print readable paths instead of raw Zod issue arrays
    (friction 8).
  - The HTTP candidate and judge wire contracts are documented (friction 12).
  - `docs/positioning.md` is refreshed against December 2026 sources
    (`market.md`, appendix).
- **Prepared, not published.** The README describes `main`, which differs
  from `dailies@0.4.0` on npm (`audit.md` 2b). The branch prepares 0.5.0 but
  does not publish or tag it; publishing stays a maintainer decision.
- **Not changed.** Other friction items (`--version`, the digest-mismatch
  hint, suite examples missing from the npm package, the suite "none" reason)
  are still open.

## Status on 2026-12-06

The synthesis above is left as written. On 2026-12-06 the founder accepted the
recommended answers to the open ADRs, and the same branch implemented them.
CURRENT on this branch:

- **Items 2 to 4.** [ADR-0011](../../decisions/0011-statistical-decision-sufficiency.md)
  and [ADR-0012](../../decisions/0012-availability-versus-integrity-failures.md)
  are Accepted and implemented in the single format as
  [`dailies/error-bounds/v1`](../../error-bounds-v1.md): error models,
  availability gaps as bounded missing evidence, and a work order on every
  bounded `inconclusive`. The suite format's precedence is unchanged (TARGET).
- **Item 5.** [ADR-0013](../../decisions/0013-signed-decision-records.md) is
  Accepted and implemented: `dailies sign` and `dailies verify` for single
  and suite reports. A forged, internally consistent report still passes
  `parseReportForInspection`. It now fails `dailies verify` against the keys a
  team trusts. Signing attests who released on a report; it does not verify
  the evidence inside it.
- **Item 6.** [ADR-0006](../../decisions/0006-third-party-eval-result-intake.md)
  is Accepted (option B) and implemented: Promptfoo, DeepEval, and Braintrust
  result files as `self_reported` evidence
  ([`../../imported-results.md`](../../imported-results.md)). The field
  mappings come from package sources, not captured runs.
- **Errata.** The "Not changed" friction items are fixed, and the dev-only
  advisories are cleared (`npm audit`: 0). 0.5.0 is still prepared, not
  published or tagged.
