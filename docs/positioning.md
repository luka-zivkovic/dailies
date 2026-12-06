# Dailies positioning note

Status: **time-sensitive market context; not product authority**

Last verified against linked sources: 2026-12-05 (previous: 2026-08-22)

Refresh this note before using it in external claims. `PRODUCT.md` and accepted
ADRs define Dailies even when competitors change. The full analysis behind
this refresh, with every source, is in
[`analysis/2026-12-05/market.md`](analysis/2026-12-05/market.md). Claims
marked UNVERIFIED there are not repeated here as fact.

## Category context

Gating AI changes in CI is now ordinary. Dailies should not claim that local
evaluation, regression testing, thresholds, CI integration, baseline or
experiment comparison, repeated trials, or multiple evaluator types are
unique.

Eval frameworks and platforms:

- [Promptfoo](https://www.promptfoo.dev/docs/integrations/ci-cd/) gates CI on
  failures or a pass-rate threshold. OpenAI
  [announced it will acquire Promptfoo](https://openai.com/index/openai-to-acquire-promptfoo/)
  on 2026-03-09; the open-source CLI continues.
- [DeepEval](https://deepeval.com/docs/evaluation-unit-testing-in-ci-cd)
  brings pytest-style evaluations into CI.
- [Braintrust](https://docs.braintrust.dev/evaluate/run-in-ci) runs
  immutable experiments in CI and compares them; it raised an $80M Series B
  in [February 2026](https://siliconangle.com/2026/02/17/braintrust-lands-80m-series-b-funding-round-become-observability-layer-ai).
- [Inspect](https://inspect.aisi.org.uk/errors-and-limits.html) keeps
  evaluation errors separate from scores, with `fail_on_error`.

Delivery and observability platforms moved into AI release in 2026:

- [Harness AI Evals](https://www.harness.io/blog/introducing-ai-evals)
  (beta, 2026-07-21) is a native pipeline step with blocking and advisory
  suites, OPA policy, and audit trails on threshold changes.
- [LaunchDarkly AgentControl](https://launchdarkly.com/docs/guides/experimentation/shipping-llm-changes)
  turns judge scores into guarded-rollout metrics.
- [Microsoft Foundry](https://learn.microsoft.com/azure/ai-foundry/how-to/evaluation-github-action)
  ships a GitHub Action for agent evals and published
  [Pass/Review/Block release-decision guidance](https://techcommunity.microsoft.com/blog/-/beyond-agent-scores-building-consequence-aware-release-gates/4559709)
  (2026-09-24).
- [AWS AgentCore Evaluations](https://aws.amazon.com/about-aws/whats-new/2026/03/agentcore-evaluations-generally-available)
  (GA 2026-03-31) supports regression testing in CI/CD.
- Dynatrace [closed its acquisition of Arize](https://www.dynatrace.com/news/press-release/dynatrace-to-acquire-arize/)
  on 2026-10-01. Arize's
  [release-gate guidance](https://arize.com/resources/evalops/) (last
  reviewed 2026-09-22) uses SHIP/HOLD/REVIEW and says "missing or invalid
  evidence produces REVIEW … it does not silently pass the gate". Dynatrace's
  release validation already has an `error` status separate from `fail`.

Ownership changes since August 2025: Humanloop shut down (2025-09-08) after
its team joined Anthropic; OpenAI acquired Statsig; Datadog acquired Eppo;
CoreWeave acquired Weights & Biases; ClickHouse acquired Langfuse; Cisco
acquired Galileo. Analysts now split the space in two: Gartner's Market Guide
for AI Evaluation and Observability Platforms (2026-02-02) and its first
Magic Quadrant for AI Governance Platforms (June 2026).

An IETF individual draft,
[Claim-Preserving Exchange of AI Evaluation Evidence](https://datatracker.ietf.org/doc/html/draft-abak-ai-evaluation-claim-preservation-00)
(2026-09-23, not IETF-endorsed), independently requires that errors,
non-execution, and absent evidence never become a measured pass, and that
scope and provenance stay visible.

## What Dailies must not claim as unique

Beyond the list above:

- a tri-state outcome: Kayenta (2018), Argo Rollouts `Inconclusive`,
  Dynatrace, Arize, and Microsoft all have one;
- "an evaluator error is not a product failure" as a principle: Inspect,
  Argo, Dynatrace, and Arize state it;
- mandatory, blocking, and advisory criteria (Harness, Microsoft);
- overrides with reasons, audit trails, and policy-as-code;
- statistical non-inferiority gating (small open-source gates exist); and
- "release gate for AI" as a phrase, which now also means release control
  for AI-*written* code (LaunchDarkly Release Autopilot, Kosli). Dailies
  gates changes *to* AI systems.

## Where the wedge still is

As of this refresh, no vendor ships these producer-neutrally:

- **evidence trust classes** (verified, deterministic, self-reported) carried
  through aggregation to the decision;
- **scope-bound claims** that keep a regression corpus, a sealed
  representative evaluation, a production sample, and manual review apart in
  the decision; and
- **a release decision record** that is reproducible from its inputs,
  evidence, and policy and could land in a governance system of record. Arize,
  Microsoft, and the IETF draft describe one; all three are guidance.

The next defensible step is decision correctness itself: a decision whose
error rate under evaluator noise is measured and stated. The
[seeded decision-correctness gate](decision-correctness-v1.md) now records
today's rates, and Proposed ADR-0011 and ADR-0012 describe how to lower them.

## What Dailies must prove

- **No false-promotion claim against a named tool.** Whether a mainstream
  gate lets an evaluator outage through depends on how it is wired:
  Promptfoo's published CI examples gate only on `failures`, not `errors`,
  but a tool's own default may fail closed by counting the outage as a
  product failure. Dailies' defensible difference on those scenarios may be
  labeling the outage as missing evidence rather than avoiding a false
  promotion. Only decision gate 5 can settle it.
- **Decisions are right at a stated error rate.** Today Dailies never falsely
  promotes in its own seeded gate, but judge noise of 3–10% makes it block an
  unchanged candidate in 55–100% of runs, always as a confident `block`.
- **Release owners act on `inconclusive` rather than bypassing it.**
  Practitioners report force-merging past flaky gates; an `inconclusive`
  without a cheap resolution path invites the same.
- **Teams without Rubrist get value.** Most evidence teams hold is
  third-party and would be `self_reported` (ADR-0001, Proposed ADR-0006).
- Scope and criterion policy stay usable enough that teams do not fall back
  to one opaque threshold.

Until comparative tests exist under decision gate 5, these are product
hypotheses rather than superiority claims.

## Regulation, read precisely

Regulation supports a sale to risk and governance owners; it does not force
one in the next few quarters.

- **EU AI Act:** Regulation (EU) 2026/1744 moved Annex III high-risk
  obligations to 2027-12-02 and Annex I to 2028-08-02. Article 12 (logging)
  and Article 43(4) (pre-determined changes are not a substantial
  modification) are unchanged.
- **US banking:** SR 11-7 was superseded by
  [SR 26-2 / OCC Bulletin 2026-13](https://www.occ.gov/news-issuances/bulletins/2026/bulletin-2026-13.html)
  on 2026-04-17, which puts generative and agentic AI out of its scope
  pending a request for information. "SR 11-7 requires this" is no longer
  true for GenAI.
- **FDA PCCPs** are structurally a pre-declared change policy with evidence,
  but few AI-enabled devices use one and no generative-AI device had been
  authorized as of June 2026.
- **ISO/IEC 42001** certification is growing from a small base.

## Demand signals

For: Anthropic's [April 23 postmortem](https://www.anthropic.com/engineering/april-23-postmortem)
(regressions shipped with "no regressions in the set of evaluations we ran");
practitioner reports of judge failures silently scored as zeros or excluded
from aggregates; poor comparability of results across tools; governance
teams reporting a model-specific evidence gap; and forced model retirements
that make every team re-decide on the provider's schedule.

Against: most teams' primary eval surface is a model vendor's console or
in-house scripts; a cheap workaround (block on deterministic checks, keep
judges advisory) removes much of the pain; failures that reach customers are
more often coverage problems than decision-logic problems; and nobody found
asks for this exact product shape. Small "AI release gate" launches in 2025–26
drew little attention.
