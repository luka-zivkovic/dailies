# /be-ambitious: what Dailies could be, and what would make it the best in its category

> **Dated analysis, not product authority.** Written on 2026-12-05 by an agent applying the be-ambitious skill for an internal review. It is market and audit context only: `PRODUCT.md` and accepted ADRs define product intent (`AGENTS.md`). Some findings were fixed later on the same branch; see the errata in [`README.md`](README.md).

Agent 3 of 3. Date: 2026-12-05. Repository at `2d1309f`. Nothing tracked was edited. The experiment code, raw results and the preregistration lived in the session's scratch space and are not in the repository; `scripts/decision-correctness.mjs` is the maintained port of the harness (see [`../../decision-correctness-v1.md`](../../decision-correctness-v1.md)).

> **Redacted copy.** Decision gate 5 keeps comparator adapters, runs, results and claims out of the repository (`PLAN.md`). During the session this agent also installed and ran a competitor's CLI as an exploratory check. Those runs, their results, and the comparator columns of the main table are removed from this copy, and plan text that named the tool now says "a competitor CLI". Nothing here supports a comparative claim.

Authority labels follow `AGENTS.md`:

- **TARGET** means `PRODUCT.md` or an Accepted ADR.
- **CURRENT** means code or tests at HEAD.
- **ASSUMPTION** means my inference, not established by either.

ADR-0006 is Proposed, so nothing here depends on it unless it says so. `docs/positioning.md` (2026-08-22) is treated as dated context only.

---

## 1. The goal beyond the goal

The release owner should ship AI changes that are actually safe, without good changes held back by noise. Each decision should be right at a stated error rate, honest when the evidence cannot decide, and recorded so that an auditor or a post-incident review can verify it without trusting Dailies.

## 2. The types that fit

- **Altitude: fits.** A release decision is exactly the kind of thing people hold meetings about. The real outcome is that bad changes are caught and good changes are not delayed. "A CLI that prints promote/block/inconclusive" is only the means.
- **Depth: fits.** The product's whole claim is that its decisions are correct. That claim has to be checked against the decision function and its real behaviour, not against the README.
- **Range: fits.** The obvious field (LLM-eval tooling) has converged on threshold gates. Biostatistics, econometrics, SRE canary analysis, forensic audit and short selling all have *methods* that apply directly.
- **Speed: skipped**, as the skill says.

## 3. The plan

### Altitude: the three-rung ladder

**Rung 1. Understand, don't fill in: make the existing decision correct under real conditions.**

Start by measuring how often today's rule decides wrongly, rather than adding features. Do it under the conditions practitioners actually hit:
- noisy LLM judges;
- rate limits;
- sparse outages;
- availability faults on the candidate side.

Then change the meaning of "sufficient evidence" so that Dailies says `inconclusive` exactly when the evidence cannot decide, and says what evidence would resolve it.

- **Setup:** a seeded-ground-truth fault and noise harness that drives the real CLI (built here), and a new Proposed ADR, because this touches ADR-0004 and ADR-0005 semantics and needs founder approval.
- **Outside judge:** the harness's known ground truth, with criteria preregistered before any run.

**Rung 2. Get to the decisions: test Dailies against what actually happened after releases.**

For 2–3 design partners, backtest Dailies over their last 20 or more AI releases:
- their historical eval exports or Rubrist receipts;
- their deploy log;
- their incident and rollback history.

Answer three questions:
- Which releases would it have blocked or held?
- Which incidents would it have caught earlier?
- How many good releases would it have delayed?

This tells the founder which of the demand-gated items (staged rollout, hosted plane, the ADR-0006 importers) are worth building. Those are TARGET-gated by demand.

- **Setup:** design partners with data, the ADR-0006 importers (Proposed, so approval is needed), and Rubrist production outcome monitoring as the post-release signal. That monitoring is ungoverned feedback, not calibration evidence, and that boundary has to be kept.
- **Outside judge:** the partners' held-out incident and rollback history.

**Rung 3. Replace the ritual.**

The ritual is a human glancing at an eval dashboard while CI returns an exit code anyone can bypass. The review exists so that risky AI changes do not reach users and safe ones are not delayed. Replace it with two things:

1. **A signed decision attestation.** It binds the candidate, scope, evidence, trust classes, policy digests and the ADR-0005 precedence row. Deploy-time admission control enforces it.
2. **Staged rollout under the same tri-state semantics.** Canary evidence uses the `production_sample` scope kind and a sequential test decides when enough evidence exists.

Run it beside the partner's current process for a quarter, and show from their own history that it would have caught problems sooner.

- **Setup:**
  - a deploy integration (admission policy or rollout analysis);
  - a CI signing identity;
  - production-sample collection;
  - demand evidence from rung 2;
  - a founder decision. Staged rollout and a hosted plane are demand-gated (TARGET), and Dailies must never become a serving-path proxy (TARGET).
- **Outside judge:** the quarter of shadow running, scored on time-to-detect and on delay to good changes.

**Ceiling.** Rungs 2 and 3 have real outside judges, but I have no access to them: no partners, no production or incident data. Rung 1 is the highest rung I can finish and check now. I did its evidence work. Its implementation needs an ADR approval I cannot give.

### Depth: Felix's four questions

**1. What a top professional would do that isn't being asked.**

A release-engineering statistician of the Kayenta or automated-canary-analysis kind, or a trial biostatistician, would first characterise the decision rule's **operating characteristics**:
- false-promote and false-block rates;
- as a function of true effect, judge noise, fault rate and corpus size.

They would want a known error rate before adding any feature. A short seller would also check whether the market leader already delivers the claimed safety property before believing that buyers will pay for it.

**2. The rawest material.**

- **The decision function itself:**
  - `decideDecision` in `src/report.ts`;
  - `applyCandidatePolicy` in `src/candidate-policy.ts`;
  - the attribution and retry logic in `src/runner.ts`, `src/errors.ts` and `src/retry.ts`.
- **The real CLI binary under seeded faults.**
- **Practitioner incident reports:**
  - a model "dropping" from 69% to 3% because 34 of 35 calls hit 429s;
  - a judge gate that "blocked fourteen PRs and a release over a weekend" before it was disabled.
- **A real judge-versus-human dataset:** `lmsys/mt_bench_human_judgments`, 3,355 human and 2,400 GPT-4 pairwise labels.

**3. Methods and tools.**

- Seeded Monte Carlo on the real binary.
- Exact finite-population inference under misclassification, by convolution of binomials. This deliberately does no super-population inference, so ADR-0003's scope-bound claim is respected.
- Rogan–Gladen-style use of sensitivity and specificity from calibration evidence.
- Manski worst-case and best-case bounds for missing items.
- Power analysis.
- Majority-of-k judging.
- Forensic re-performance and tamper probes.
- For rung 3: in-toto/Sigstore-style attestations and group-sequential tests.

**4. What, other than me, shows the result is right.**

- Known ground truth in the mocks.
- The real Dailies CLI.
- Preregistered pass criteria, written before any run in `exp/PREREGISTRATION.md`.
- Later: partners' incident history, and ultimately the repo's own Gate-5 independent blind study.

**Hard target.** Zero false promotions **and** at most 5% false blocks across a realistic grid:
- judge noise f up to 10%;
- 5% transient judge outages;
- candidate-side rate limits.

Every `inconclusive` must also carry a remedy that resolves it when followed. CURRENT Dailies meets the first half only (see Results).

### Range: verbs, then the crew

**Nouns to verbs.** "A release-gate CLI" means:
- deciding, under uncertainty, whether to expose more users to a change in a stochastic system;
- telling *wrong* from *absent*;
- keeping a claim bound to the population it was measured on;
- getting a busy engineer to act on "not enough evidence" instead of overriding it;
- leaving a record that survives an adversarial post-incident review.

**The crew.** Each was run by me in sequence, as instructed, with no subagents. Each did the field's method, not its vocabulary.

| Field | Job they'd actually do | Method / tool used here |
|---|---|---|
| Biostatistician (trial methodology) | Measure the rule's error rates; design a rule with guaranteed error rates; power planning | Seeded OC curves on the real CLI; exact misclassification-aware tri-state; power table (`analyze.mjs`, `power.mjs`) |
| Econometrician (partial identification) | Decide without assuming *why* data are missing | Manski bounds: promote only if it holds when every missing item failed; block only if it holds when every missing item passed |
| SRE canary analyst (Kayenta-style ACA) | Separate availability faults from product faults; make "marginal" actionable | Candidate-side 429 scenario; retry budgets; Kayenta's pass/marginal/fail as precedent |
| Forensic auditor | Re-perform the decision from the record alone; try to forge it | Independent 15-line re-derivation of 423 decisions; four tamper probes against `parseReportForInspection` (`audit.mjs`) |
| Short seller | Find the gap between the narrative and the numbers; check whether the market already sells it | Market scan (OpenAI–Promptfoo, Arize's Sept 2026 "release gates" guide); exploratory comparator check (redacted) |

## 4. What it needs

| Need | Status |
|---|---|
| Repo, ADRs, code, tests | **Present** |
| Linux, Node 20+, npm/PyPI, Hugging Face datasets | **Present** |
| Real Dailies CLI and `scripts/mock-rubrist.mjs` | **Present.** The mock scripts outcomes per criterion, not per item, so I used HTTP mocks with seeded truth |
| Real judge-versus-human data | **Present** (MT-Bench labels) |
| LLM API keys, to measure real judge flip rates and error correlation on rubric-style binary judging | **Missing.** Would replace the assumed f-grid with measured f and correlation |
| Founder approval of a new ADR (statistical sufficiency, availability bounds, attribution) | **Missing.** Needed before any runtime change |
| ADR-0006 acceptance (importers) | **Missing.** Needed for rung 2 |
| Design partners with release history, eval exports and incident/rollback logs | **Missing.** Unlocks rung 2 |
| Deploy integration, signing identity and production-sample collection | **Missing.** Unlocks rung 3, which is demand-gated |
| Gate-5 owners, sampling frame and budget | **Missing.** Unlocks any external comparative claim |

## 5. The rewritten prompt

```text
/be-ambitious Treat Dailies' core promise — "the release decision is right, and says
inconclusive exactly when the evidence can't decide" — as a hypothesis to test, not a
feature list to extend.

1. Measure, don't describe: build a seeded-ground-truth harness (mock candidate + mock
   judge, known per-item truth) that drives the REAL `dailies` CLI. Sweep judge noise
   f ∈ {0, .03, .06, .10}, transient judge outages, correlated outages on hard items,
   and candidate-side 429s. Report false-promote / false-block / inconclusive rates per
   cell. Calibrate f against real judge-vs-human data (e.g. MT-Bench human judgments).
2. Attack the belief: check, as exploration only, whether a competitor CLI would make
   the same decisions, and try to forge a report and see if inspection catches it.
3. Propose — as a Proposed ADR, not code — a decision rule that keeps ADR-0003's
   scope-bound claim (no super-population inference) but treats judge error as
   measurement uncertainty (using calibration sensitivity/specificity Rubrist already
   emits), bounds availability gaps (Manski worst/best case) while keeping integrity
   failures inconclusive, lets customer policy say whether candidate timeouts are product
   failures, and makes every inconclusive name the cheapest evidence that would resolve it.
4. Name the access needed to test it against real release history (design partners,
   incident/rollback logs) and do not fake it.

Constraints: no edits to tracked files, no comparative claims (Gate 5 is open), label
every claim TARGET/CURRENT/ASSUMPTION.

Outside judge: the harness's known ground truth, with pass criteria written down before
any run. Pass = the proposed rule has 0 false promotions and ≤5% false blocks in every
cell of the grid, and the CURRENT rule's numbers are reported even where they look bad.
```

## 6. Next

The highest rung I can finish and check with the access I have is **rung 1's evidence**, and it is done below.

Rung 1's *implementation* changes accepted decision semantics:
- ADR-0004 trial rules;
- ADR-0005 rows 1, 2 and 4;
- charter principle 8.

So it needs explicit founder approval of a new Proposed ADR before any code. The next step is to ask the founder whether to:
- draft that ADR ("Statistical sufficiency, availability bounds and candidate attribution"); and
- move this harness into the repo as an authored correctness gate, like the invariant gate, explicitly barred from comparative claims.

---

## Results of the work actually done (rung 1), with the judge's verdict

### Setup and compute

- **Instrument.** The real Dailies CLI, built from `2d1309f` in a scratch export: single format, HTTP candidate, HTTP judge admitted through a recorded `self_reported` override. That override is the CURRENT on-ramp for platform users, per the README. `decideDecision` is shared by every judge type except for trust admissibility.
- **Truth.** The mocks encode each item's true correctness. Noise and faults are seeded per (scenario, seed, item, attempt).
- **Generous to Dailies.** Baseline labels are clean. In CURRENT Dailies the baseline is a stored label, itself usually one noisy judge sample, which would add more spurious regressions.
- **Default policy.** `minPassRate .90`, `maxRegressions 2`.
- **Compute.** 423 Dailies CLI runs took 57 s.

### Main table (real CLI; wrong = against seeded truth)

PROPOSED is the offline rule, not Dailies behaviour. Comparator columns are removed from this copy.

| Scenario (truth) | Dailies CURRENT | PROPOSED rule |
|---|---|---|
| A0 f=0 unchanged (promote) | P40 — 0% wrong | P40 |
| A1 f=0 6-pt regression (block) | B40 — 0% wrong | B40 |
| A0 f=.03 (promote) | P15/B25 — **62.5% false block, 0 inconclusive** | P15/I25 — 0 wrong |
| A1 f=.03 (block) | B40 | B29/I11 |
| A0 f=.06 (promote) | P2/B38 — **95% false block** | P3/B2/I35 — 5% wrong |
| A1 f=.06 (block) | B40 | B18/I22 |
| A0 f=.10 (promote) | B40 — **100% false block** | P6/B5/I29 — **12.5% wrong** |
| A1 f=.10 (block) | B40 | B8/I32 |
| README-strict `maxRegressions 0`, A0 f=.03 | **92.5% false block** | – |
| B1: judge outages on hard items, regressed candidate (block) | **I30 — 0 false promote** | B6/I24 |
| B2: N=200, 5% transient judge 503s per attempt, good candidate (promote) | P21/I19 — **47.5% inconclusive** | P40 |
| B3: 10% candidate 429s per attempt, good candidate (promote) | P12/B18 — **60% false block** (`candidate_execution_failure`) | P28/I2 |
| B3x: 97% candidate 429s, like the 34-of-35 incident (promote) | B3/3 | I3/3 |

### Real judge-noise data (MT-Bench, computed from raw labels)

- GPT-4 versus human agreement is **85.6%** on non-tie pairs (1823/2129), and 66.2% including ties.
- Human versus human agreement is 82.7% on non-tie pairs (1282/1550).

These reproduce the published MT-Bench figures. A pairwise judge disagrees with a reference about 14% of the time, so my f-grid (up to 10%) is not pessimistic. ASSUMPTION: narrow binary rubric judging is likely to be lower, but that is unmeasured here because I had no keys.

### Power planning (model validated against the CLI)

The model's CURRENT false-block rates for A0 (62%, 93%, 100% at f = .03, .06, .10) match the CLI's (62.5%, 95%, 100%).

- **More cases make CURRENT worse.** At N=300 the false-block rate is 82% at f=.03 and 100% at f=.06. Judge noise *biases* the observed pass rate down and adds spurious regressions in proportion to N. It is bias, not variance.
- **Majority-of-k judging fixes it.**
  - Majority-of-3 at f=.06 gives a CURRENT false-block rate of 9%; the PROPOSED rule decides correctly in 91–98% of runs.
  - Majority-of-5 gives 0% false blocks.
- **Caveat.** That majority-voting result assumes independent judge errors. That is optimistic: practitioners report judges that are "consistently wrong 5/5", and much of the MT-Bench disagreement is systematic. The systematic part needs calibration-based correction, not repeats.

### Forensic audit

- **Re-performance.** Independent code that does not import Dailies, using only the documented precedence, re-derived **423 of 423** decisions from `report.json` alone. The decisions are internally reproducible (TARGET principle 6 holds).
- **Tamper probes against `parseReportForInspection`:**
  - Flipping one item: rejected.
  - Editing only the decision: rejected.
  - Flipping one item and re-totalling everything: **accepted**.
  - Forging every item as a pass and promoting: **accepted**.
- **Meaning.** A single-format report is self-consistent but not tamper-evident for `self_reported` evidence. The trust class honestly warns about this, but nothing signs the record.

### The judge's verdict on the preregistered hypotheses

| Hypothesis | Verdict |
|---|---|
| **H1** (home turf) | **Dailies false-promoted 0 of 30.** Its comparative half is not reported here (decision gate 5). The exploratory check was enough to retire the dated "materially fewer false promotions" hypothesis as an external claim: a gate that counts evaluator outages as failures also avoids the false promotion, so Dailies' difference on this scenario may be *labelling* (inconclusive, not block). |
| **H2** (noise on complete evidence) | **Falsified, as predicted.** At f=.03, 62.5% of decisions were wrong and 0% were inconclusive. The tri-state never fires on the most common real failure. |
| **H3** (scale fragility) | **Confirmed.** 47.5% of runs were inconclusive, and **19 of 19** of those were decision-identified under Manski bounds. They were avoidable with zero false promotions. |
| **H4** (attribution) | **Confirmed.** 60% false block. A CI-quota 429 is scored as "candidate should not advance": exactly the wrong-versus-absent mistake the product exists to avoid. |
| **H5** (proposed rule) | **Fail at f=.10**: 5 of 40 wrong (12.5%) against a 5% criterion. Pass at f ≤ .06 (0% and 5%). Its honest cost is 28–88% inconclusive in noisy cells at N=100: a 100-case corpus judged once by a 6–10% noisy judge cannot decide a 6-point regression, and the product should say so and name the remedy. |

### What this says about "what Dailies could be" and "best in category"

The repo's core belief is that "the wedge is trust-classified, scope-bound, tri-state decisions; buyers will care." It survives only in part.

- **Buyers do care. (ASSUMPTION, but with evidence.)** Arize published, on 2026-09-22, a recommended three-outcome gate:
  - HOLD, REVIEW and SHIP;
  - missing evidence goes to REVIEW;
  - "distinguish a failing system from an evaluator that could not run";
  - paired confidence intervals.
  - So the idea is now an incumbent *practice*, not a secret.
- **It is not the moat.** Failing closed on evaluator errors, separating them from product failures, and reporting intervals for repeated runs are incumbent practice or published guidance (see [`market.md`](market.md)).
- **What no one in this scan does (ASSUMPTION; I did not check every vendor's docs):**
  - (a) decide correctly under measurement noise, with a stated error rate;
  - (b) propagate evaluator calibration into the release decision;
  - (c) emit an inconclusive that is a work order;
  - (d) produce a vendor-neutral, verifiable decision record.

So the ambitious and defensible version of Dailies is **the decision of record for AI releases**: a decision with a known error rate, honest uncertainty, and an independently verifiable record, sitting between any eval platform and any deploy system.

### Recommendations

Each one is labelled with what it raises. Each needs an ADR or approval as noted.

1. **Standard: make sufficiency statistical, not just complete.**
   - A decision is promote or block only if it holds across the plausible range implied by the evaluator's calibrated error rates and by repeated trials when present. Otherwise it is inconclusive.
   - Use Rubrist's existing `truth_pass_recall` and `truth_fail_recall` to correct the decision, not only to gate admission. CURRENT: calibration gates admission only.
   - TARGET support: PRODUCT.md already lists "whether the available evidence is sufficient to decide" as Dailies' decision, and ADR-0004 anticipates confidence-bound trial rules.
   - **Needs:** a new ADR.
2. **Standard: split integrity failures from availability gaps.**
   - Tamper, digest, protocol or swap failures stay `inconclusive`.
   - Timeouts, 429 or 5xx, and transport failures become missing items under worst-case and best-case bounds.
   - Principle 2 still holds: worst-case imputation cannot promote by accident.
   - **Needs:** a change to principle 8 and ADR-0005 rows 1 and 4, by founder decision.
3. **Standard: candidate attribution should follow ADR-0005 row 2's own wording**, "attributable to the candidate rather than the evidence channel".
   - Availability faults at the candidate stage should not block by default.
   - Customer policy should declare whether candidate timeouts are product failures (TARGET principle 3).
   - Use a Retry-After-aware retry budget within the release deadline (allowed by ADR-0002).
4. **Outcome: every `inconclusive` names the cheapest resolving evidence**, from power analysis: rerun the failed items, use k judge votes, add M cases, or calibrate the judge. This is the hypothesis the dated positioning note says must be proven: "release owners can act on inconclusive rather than bypassing it."
5. **Perspective: the record as evidence.** Sign the decision as an attestation over the candidate, scope, evidence and policy digests, so that:
   - deploy admission can enforce it;
   - an auditor can verify it.
   - Today a consistently forged `self_reported` report passes inspection.
   - This is a local capability, not the demand-gated hosted plane.
   - **Needs:** an ADR.
6. **Perspective: retire claims the data does not support.**
   - Do not headline "fewer false promotions" against any named tool.
   - Claim only what a harness like this can show: right more often under noise, wrong-versus-absent labelled correctly, verifiable.
   - Refresh `docs/positioning.md` for:
     - OpenAI–Promptfoo (March 2026);
     - Arize's three-outcome guide.

### Limits of this evidence

- **Authored, not independent.** It was authored by an interested party, not blind, and is not Gate-5 evidence, so no external or comparative claim may rest on it. The exploratory comparator runs are deliberately not reproduced here while Gate 5 is open.
- **Synthetic and symmetric.** The judge noise is symmetric and independent; real judges show leniency bias and correlated errors, and asymmetric noise was **not** tested.
- **Judge error treated as known.** The PROPOSED rule takes the judge error rate as known. In practice it comes from calibration, with its own uncertainty, which would widen the bounds.
- **HTTP judge path only.** The Rubrist verified path fails at batch level, so only the HTTP judge path was exercised per item.
- **Run counts.** 30–40 runs per cell give wide intervals. For example, 5 of 40 has a 95% interval of roughly 4% to 27%.

### Reproduce

The session's scratch harness is not in the repository. `npm run decision:correctness` runs its maintained port, without the comparator and without the offline PROPOSED rule, over a smaller seed set; see [`../../decision-correctness-v1.md`](../../decision-correctness-v1.md).

### Sources

- [OpenRouter: gating PRs on LLM evals](https://openrouter.ai/blog/tutorials/how-to-gate-pull-requests-on-llm-evals-in-ci/)
- [Distinguishing wrong from absent (the 69%→3% 429 incident)](https://dev.to/egnaro9/distinguishing-wrong-from-absent-57ep)
- [We gated CI on six eval frameworks](https://dev.to/ethanwritesai/we-gated-ci-on-six-open-source-llm-eval-frameworks-only-two-survived-the-merge-queue-5elf)
- [Stochastic judges used as deterministic oracles](https://dev.to/gabrielanhaia/every-llm-eval-library-has-the-same-bug-stochastic-judges-used-as-deterministic-oracles-16o8)
- [Your evals are flaky too](https://dev.to/saurav_bhattacharya/your-evals-are-flaky-too-stop-trusting-a-pass-rate-you-cant-reproduce-6pk)
- [Miller, Adding Error Bars to Evals (arXiv:2411.00640)](https://arxiv.org/abs/2411.00640)
- [Anthropic: statistical approach to model evals](https://www.anthropic.com/research/statistical-approach-to-model-evals)
- [promptfoo CI/CD docs](https://promptfoo.dev/docs/integrations/ci-cd/)
- [OpenAI to acquire Promptfoo](https://openai.com/index/openai-to-acquire-promptfoo/)
- [TechCrunch on the acquisition](https://www.techcrunch.com/2026/03/09/openai-acquires-promptfoo-to-secure-its-ai-agents/)
- [Futurum on Promptfoo's Fortune 500 footprint](https://futurumgroup.com/insights/openai-acquires-promptfoo-gaining-25-foothold-in-fortune-500-enterprises/)
- [Arize: EvalOps release gates (reviewed 2026-09-22)](https://arize.com/?p=32137)
- [CSA note on the EU AI Act and ISO 42001 (context only)](https://labs.cloudsecurityalliance.org/research/csa-research-note-eu-ai-act-pren-18286-iso-42001-20260428/)
- [lmsys/mt_bench_human_judgments](https://huggingface.co/datasets/lmsys/mt_bench_human_judgments)
