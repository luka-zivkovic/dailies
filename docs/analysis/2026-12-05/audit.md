# Dailies ground-truth audit

> **Dated analysis, not product authority.** Written on 2026-12-05 by an audit agent for an internal review. It is market and audit context only: `PRODUCT.md` and accepted ADRs define product intent (`AGENTS.md`). Some findings were fixed later on the same branch; see the errata in [`README.md`](README.md).


Date: 2026-12-05. Repo at `2d1309f` (same tree as `origin/main` that day). npm: `dailies@0.4.0` (published 2026-09-23).

Labels: **TARGET** means charter (`PRODUCT.md`) or accepted-ADR intent. **CURRENT** means I verified it in code, tests, or by running the tool. **ASSUMPTION** means my inference. ADR-0006 is Proposed, so it is not treated as intent.

Method: I read the docs in the order AGENTS.md prescribes, then the source and tests. I ran everything in a scratch clone; the working tree was left untouched.

---

## 0. Command results (CURRENT)

| Step | Result |
| --- | --- |
| `npm ci` | 57 packages in 3.4 s. **6 vulnerabilities (3 moderate, 3 high)**, including **zod <4.6.6 (high, memory exhaustion, GHSA-mrhx-c7xc-m3w5)**. zod is a *runtime* dependency (`package.json` `dependencies`). Dependabot PR #33 (zod 4.6.6) is still open. |
| `npm run build` (tsc) | Clean, 5.2 s. |
| `npx vitest run` | **30 files, 331 tests, 331 passed, 0 failed. 13.1 s wall** (vitest reported 13.12 s). |
| `npm run invariant:batch6` | 24 scenarios, 48 trials. 0 false promotions, 0 false blocks, 0 oracle mismatches, `passed: true`. 10.6 s. |
| `npm pack --dry-run` | 68 files, 226.8 kB packed, 3.0 MB unpacked. Ships `dist/robustness.*` (129 kB of .d.ts), the internal test harness. |

## 1. Measurements (CURRENT)

**Code**
- `src/`: 10,430 lines in 32 files. By area:
  - single-format path (runner, report, config, judge, candidate, http, retry, errors, inputs, pool): **2,096 (20%)**
  - Rubrist artifact verification (rubrist, receipt, identity, canonical, suite-manifest, binary-calibration, calibration-file): **2,363 (23%)**
  - suite and policy path, which only works with Rubrist (candidate-assessment-*, candidate-policy, suite-*, release-policy, calibration-policy): **4,141 (40%)**
  - internal robustness harness, shipped in the npm package: **966 (9%)**
  - cli, init, digest, index, contracts: 864 (8%)
  - Code that depends on Rubrist is about **62% of src**.
- `test/`: 9,274 lines in 32 files, of which roughly 57% exercises Rubrist and suite paths. `scripts/`: 2,364 lines, including a 1,256-line invariant harness and a 269-line mock Rubrist.

**Docs and artifacts**
- Markdown: 4,407 lines in total.
  - Governance and planning: about 2,356 lines (PRODUCT 146, PLAN 110, AGENTS/CLAUDE/CONTRIBUTING 119, 10 ADRs 702 + index 23, implementation-batches 911, glossary 112, positioning 59, invariant doc 146, batch0 inventory 28).
  - User-facing: about 1,120 lines (README 369, single-format 120, suite-format 244, examples README 67, SKILL 114, CHANGELOG 181, SECURITY 25).
  - Vendored Rubrist contract specs: 931 lines. The `contracts/` directory is 318 kB of vendored Rubrist schemas, fixtures, and conformance corpora.
- **Governance to user-facing docs is about 2.1 to 1.** In `docs/implementation-batches.md` (911 lines), only about 110 lines are Dailies-specific (Batch 1B, the Dailies parts of Batches 3, 5, and 6). Most of it is Rubrist and Casefile status (Batch 8 alone is about 285 lines).

**Contract surface a user may meet:** 15 versioned identifiers in `src/`:
- 9 Dailies: single-config, single-report, suite-config, suite-report, release-policy, weighted-pass-rate, binary-calibration-requirement, and 3 authored-invariant contracts
- 5 Rubrist: assessment-receipt, evaluator-suite-manifest, binary-calibration, the calibration private-ledger, evaluator-identity
- plus 3 rule kinds: `binary_threshold/v1`, `pass_rate_operand/v1`, `all_trials_meet/v1`

What each type of user must learn:
- A **single-format** user needs 5 things: the config, the JSONL case schema, the HTTP candidate convention, the HTTP judge wire contract, and the report.
- A **suite** user needs about 12. The case schema also differs between formats: `baseline_label` in single versus `baseline_labels` keyed by criterion in suite.

**Config size:** single example 26 keys. Suite example 58 keys. Calibrated suite example **195 keys** for two criteria.

**Usage signals:**
- npm downloads: **57 last month** (2026-11-04 to 12-03), 10 last week, 969 all-time (604 of those in August, the launch and mirror spike).
- GitHub: **0 stars, 0 forks, 0 watchers**. All 33 issues and PRs were opened by the author or dependabot. There is not one external issue.
- Last commit was 2026-09-29. There were **no commits in October or November**. 57 commits in total, all in August and September.
- I could not check whether Rubrist is publicly available: it is not on npm, and the GitHub API returned 403 to this session.

## 2. Quickstart and realistic runs (CURRENT, quoting exact output)

### 2a. README quickstart from the registry
```
npm install --save-dev dailies   # 0.9 s
npx dailies init                 # creates dailies.cases.jsonl + dailies.config.json
npx dailies --config dailies.config.json
decision: promote | pass rate 100.0% (3/3), regressions 0, evaluated 3/3, errored 0   # 0.47 s, exit 0
```
- Time to the demo `promote` is **under one minute**.
- The demo is trivial. The candidate is `printf %s {input}`, and each case's `baseline_output` is its own input, so the gate checks that echo works.
- `report.md` is short and clear: decision, scope, digest, trust class, pass rate against the threshold, comparison counts, errored counts.
- There is no `--version` flag: `error: unknown option '--version'`.

### 2b. Main and npm have diverged (CURRENT, serious)
- The published 0.4.0 `init` writes `"schemaVersion": 4`.
- The README on `main` (`README.md:212`), the "Minimal configuration" section, and `docs/single-format.md` document `"contract": "dailies/single-config/v1", "schemaVersion": 1`. That is an unreleased breaking change sitting under "Unreleased" in the CHANGELOG.
- A config in the documented shape, run with the published CLI:
  ```
  dailies error: unsupported config schema version: 1; release execution requires schemaVersion 4
  dailies error: unsupported config schema version: 1; dailies digest supports schemaVersion 4, 5, 6
  ```
- The GitHub Action defaults to `version: '0.4.0'` (`action.yml`), and the README's CI example uses `uses: luka-zivkovic/dailies@main` (`README.md:166`). Someone who follows the GitHub landing page gets configs that the shipped CLI and Action refuse. This has gone unreleased for over two months.

### 2c. Corpus edit (good path)
- Appending a case gives `dailies error: input artifact digest mismatch: expected sha256:469d…, observed sha256:7d5b…` (exit 2).
- The run-time error does **not** suggest `dailies digest`. Only `digest --check` prints that hint.
- `dailies digest --config …` fixes it in one command, and its output is clear.
- Critique (ASSUMPTION): `expectedItems` is redundant with the byte digest, and because `digest` rewrites both automatically, the pin catches drift but protects nothing. Whoever edits the corpus also re-pins it.

### 2d. A flaky or timing-out candidate (command)
The candidate script hangs on one input, exits 1 the first time on another (transient), and passes the rest. Thresholds were minPassRate 0.8 and maxRegressions 1.
```
decision: block | pass rate 60.0% (3/5), regressions 0, evaluated 3/5, errored 2   exit=1
- error: candidate failed after 2 attempt(s): candidate command timed out after 1000ms
- error: candidate failed after 1 attempt(s): candidate command failed: Command failed: /bin/sh -c node candidate.mjs 'flaky case'
```
- A **non-zero exit is never retried.** The error is classified `execution`, and only timeout, transport, HTTP 429, and 5xx are retryable (`src/errors.ts:83-88`).
- The attempt count is hard-coded at 2 (`src/retry.ts:8`) and cannot be configured.
- With minPassRate lowered to 0.5, the run still gives `block`. The markdown shows "Pass rate 60.0% — threshold ≥ 50.0%" and "Regressions 0 — threshold ≤ 5" with **no line saying why it blocked**. The single report has no `decisionPrecedence` field; only the suite report has one.

### 2e. Scale: 1000 cases, one candidate error
```
decision: block | pass rate 99.9% (999/1000), regressions 0, evaluated 999/1000, errored 1   exit=1   (2.4 s)
```
- One candidate exit out of 1000 blocks the release even though both thresholds pass (≥95%, ≤20 regressions).
- There is no tolerance setting for candidate errors, although there is one for regressions. For LLM candidates, where occasional provider errors are normal, this either causes routine blocks or pushes users to wrap the candidate so it never fails (ASSUMPTION).
- Engine overhead is negligible. The report is 659 kB of JSON plus a 1.1 kB summary.

### 2f. Misconfigured candidate URL (nothing listening)
```
decision: block | pass rate 0.0% (0/5), regressions 0, evaluated 0/5, errored 5   exit=1
- Trust: **unavailable** (exact_match_v1; no completed evidence)
- error: candidate failed after 2 attempt(s): candidate transport failed: fetch failed
```
- A typo in the URL produces `block`, which the README defines as "Complete, admissible evidence shows that the candidate violates policy" (README "How it works"). Here there is **zero** completed evidence.
- The invariant gate encodes this as correct (`transport-candidate-failure-blocks`, `scripts/invariant-robustness.mjs:812`), so "0 false blocks" holds by definition.
- A candidate returning a malformed `output` field gives `inconclusive` instead (`protocol-malformed-candidate-inconclusive`). An unreachable candidate counts as the candidate's fault; a malformed one counts as the channel's.

### 2g. HTTP judge (the only way to get model-graded evidence without Rubrist)
I wrote a 12-line judge server and a config by hand.
- **No override:** `decision: inconclusive … dailies inconclusive: complete self_reported evidence is not admitted by the configured trust policy. Record an explicit policy override where appropriate. Exiting 2 (run error).` The message does not name the config key, `trustPolicy.selfReportedOverride.reason`.
- **With override:** `promote`. The report shows "Trust: **self_reported** … Self-reported evidence override: <reason>". This is good and visible.
- **Judge returning 500 on every third call:** retried and promoted. Retrying 5xx works.
- **Admitting the class without a reason:** a raw Zod issue array is printed as the error. Config typos (`threshold` for `thresholds`) also come out as raw Zod JSON.
- **The HTTP judge wire contract is not documented anywhere a user would look.** The request `{input, candidate_output, baseline_output?}` and the strict response `{score:number, pass:boolean, reason?}` appear only in `src/judge.ts:6-11,47-56`. README, `docs/single-format.md`, and SKILL.md all omit them. The HTTP candidate's `{"output": …}` convention is likewise only in code comments (`src/config.ts`, `src/candidate.ts`).

### 2h. Suite example with the mock Rubrist (repo clone only)
- `scripts/mock-rubrist.mjs` and `fixtures/` are **not in the npm package** (`package.json` `files: ["dist","CHANGELOG.md"]`), so an npm user cannot run the suite examples.
- All-pass mock: both `suite/` and `suite-calibrated/` give `promote`, `precedence policy_satisfied`, in about 0.2 s each.
- `--fail-criterion criterionv_safety_1`: `block`, `precedence complete_blocking_failure`. Correct.
- `--abstain-criterion criterionv_refund_policy_2`: `block`. The markdown shows "Abstained (counted as not passing): 3". Correct per ADR-0009.
- **No stub listening:**
  ```
  decision: inconclusive | criteria 2, candidate assessment completed, precedence required_integrity_failure
  ```
  - The summary says "candidate assessment **completed**".
  - Each criterion in the markdown shows "Candidate pass rate: **0.0% (0/3)**", "Release admissibility reason: none", "Rule passed: not evaluated".
  - The actual cause, `Rubrist batch submit transport failed: fetch failed`, appears **only** in JSON at `candidateAssessment.report.criteria[i].evidence.error`. A release owner reading report.md would think the candidate failed every case.
- Suite markdown also prints "Calibration evidence: incomplete (unavailable)" and "0/2 verified" for criteria where calibration is *not required*. It formats artifact age as raw `8967323314 ms`, and its decision statement is a single 600-character sentence holding four digests.
- **The mock's scripted receipts get trust class `verified`** (`candidateAssessment.report.criteria[0].trust = {class: verified, derivation: rubrist_receipt_v1, admissible: true}`). See B2.
- Process note: when I killed my first mock with `kill $!`, only the subshell died, and the next "no stub" run hit the live mock and promoted. That was my harness error, not a Dailies bug. It does show that nothing in the report says *which* endpoint produced the evidence beyond the URL in config.

### 2i. GitHub Action step logic (`scripts/action-run.sh`, run locally)
- With a 0.4.0-format config: promote, outputs set, summary appended. Works.
- With a main-format config and the default `version`: the CLI fails on the config, and the action reports `decision=inconclusive`, `::error::Dailies was inconclusive: required evidence is missing, failed, or not trusted`, and an empty report path.
- **With `fail-on-inconclusive: false`, the same invalid config passes the step** (exit 0, `::warning::`). Exit code 2 merges "run or config error" with "inconclusive evidence" (`README` CLI table; `scripts/action-run.sh:144-148`). So a config typo or an unpinned corpus edit can silently turn the gate into a warning that never ends. This contradicts the spirit of charter principle 2 (ASSUMPTION about real-world impact; the mechanism is CURRENT).
- Tags `v0.4.0` and `v0.2.1` exist on the remote, so pinning is possible. The README example still uses `@main`, and SKILL.md uses `@main`.

### 2j. Steps from install to a first real, non-demo gate (ASSUMPTION on times, CURRENT on steps)
- **Deterministic candidate (exact-match):**
  1. install
  2. init
  3. hand-write real JSONL with exact expected outputs
  4. rewrite the 6-field scope block
  5. rewrite the candidate template
  6. set thresholds
  7. `digest`
  8. run

  That is 8 steps and about 15 to 30 minutes. It is only meaningful for deterministic programs.
- **LLM output without Rubrist:** the same steps, plus:
  - write and host an HTTP judge service against an undocumented contract
  - start it in CI
  - add `trustPolicy.admissibleClasses:["self_reported"]` and an override reason
  - pin the Action version to match the config format

  That is about 11 steps and **hours** of work. Every report is permanently labelled `self_reported` and needs a waiver.
- **Verified evidence or multiple criteria:** you need a running Rubrist deployment, authored evaluators, a suite manifest whose digest you pin, a policy that matches the manifest order exactly, and possibly calibration artifacts. You cannot do this from public npm artifacts today.

---

## A. What Dailies is

**CURRENT.**
- Dailies is a local Node CLI and composite GitHub Action. It runs a command or HTTP candidate once per case over a byte-pinned JSONL file and grades the output with exact-match, a self-reported HTTP judge, or a Rubrist receipt. It compares each grade with a hand-written historical `baseline_label` and maps the totals to `promote`, `block`, or `inconclusive` (exit 0, 1, or 2) under a fixed precedence.
- Its richer half, the suite format, is a carefully verified *consumer of Rubrist artifacts*:
  - It applies mandatory, blocking, advisory, or compensatory criterion roles and optional calibration requirements to receipts fetched from a Rubrist HTTP endpoint.
  - It is only reachable with Rubrist, it is about 62% of the code, and as far as the evidence shows it has no external users.

**TARGET** (`PRODUCT.md`, ADR-0001 to 0005).
- A release-decision layer for the "release owner". It runs or coordinates *paired baseline/candidate execution* over *several declared evidence scopes*: regression, sealed representative, production sample, manual review. It applies customer policy with exceptions and overrides, and emits an auditable tri-state decision whose claim never exceeds those scopes.
- It would eventually consume Casefile evidence and possibly drive staged rollouts (demand-gated).

**Main gaps between CURRENT and TARGET:**
- The baseline is never executed: `baseline_label` is an unprovenanced string (`src/config.ts:187`, `src/candidate-assessment-config.ts:19`).
- There is exactly one release scope per config and no combination rule across scopes. A grep found no multi-scope structure.
- There are no exceptions or waivers beyond the self-reported override.
- Candidates run as a single trial: repeated candidate execution is demand-gated.
- There is no Casefile intake.

---

## B. Distinctive semantics: how complete, how tested, how copyable

| Semantic | Implementation (CURRENT) | Tests (CURRENT) | Hard to replicate? (ASSUMPTION) |
| --- | --- | --- | --- |
| **Tri-state decision and exit codes** | `decideDecision` is **14 lines** (`src/report.ts:818-831`). `decideExitCode` is at `:850`. | Strong. `decision-properties.test.ts` and `single-report.test.ts`, plus 24 invariant scenarios. | **Trivial.** A weekend for Promptfoo or DeepEval. Exit 2 also merges run errors with inconclusive (2i), which weakens the semantics. |
| **Evidence trust classes** | Derived from the integration path, not asserted by the judge (`src/runner.ts:108,308-313`). Self-reported needs `admissibleClasses` plus a reasoned override, enforced by the schema (`src/config.ts` trustPolicySchema). | Good. Tests show "does not let an HTTP judge assert its own trust class" and a "coordinated HTTP-to-exact trust masquerade" is rejected. | **The concept is easy, about 50 lines.** The weak point: **`verified` means the receipt is internally consistent and bound to the submitted content, not that it is authentic.** `verifyRubristReceipt` (`src/rubrist-receipt.ts:138-172`) recomputes SHA-256 digests and counters; there is no signature or key (a grep for signature/hmac/key found nothing). The 269-line mock earns `verified`. Anyone who emits a Rubrist-shaped receipt gets the top trust class. ADR-0001 explicitly defers a signed protocol, but this weakens the core trust claim. |
| **Scope-bound claims** | The scope is a user-declared label (`kind`, `id`, `collectionProcedure`, `population`, `timeWindow`) plus the JSONL digest, all copied into the decision statement. The only behavioural rule: `production_sample` needs a time range (`src/config.ts:62`). Nothing checks that a "sealed_representative_evaluation" is sealed. There is one scope per run. | Scope-less configs, digest drift, and count drift are rejected (single-report tests). | **Trivial to copy** as reporting discipline. The valuable target piece, combining several scopes without pooling, is **not implemented**. |
| **Paired baseline/candidate cells** | `compareOutcome` is 7 lines (`src/report.ts:42-49`): regression, improvement, stable pass, stable fail, unpaired. **The baseline is a static label in JSONL, never executed or judged by Dailies, and has no evaluator identity or trust class.** So a "regression" can mean the judge drifted against an old hand label, not that the candidate changed. | Tested (no baseline pass is inferred from `baseline_output`; stable fails stay visible). | **Trivial.** The "pairing" is weaker than the charter implies, because the strict trust apparatus covers only the candidate side. |
| **Decision precedence (ADR-0005)** | Single format: rows 1, 2, 4, 5 in the 14-line function. Suite: all five rows plus compensation failure in `applyCandidatePolicy` (`src/candidate-policy.ts:239-327`; returns at 310, 313, 317, 322, 325), with `decisionPrecedence` recorded in the suite report. | Good. "implements the accepted mixed-evidence precedence exactly" and "preserves all mixed-evidence precedence combinations" cover it, plus invariant scenarios `multi-candidate-*` and `multi-suite-*`. The "property" tests are exhaustive small enumerations, not generative (no fast-check). | **The logic is about 40 lines.** The *precedence table as a published, reasoned spec* is worth more than the code. Row 2 ("candidate failure blocks") is applied to transport and connection-refused errors, which yields a block with zero evidence (2f), and to a 1-in-1000 error with no tolerance (2e). |
| **Abstention counts as not passing (ADR-0009)** | `rubristJudgedResult` (`src/runner.ts`) and suite totals: `abstained` is a subset of `failed`, and it compares with the baseline as a fail does. | Tested. My mock run showed it. | **Trivial** (one line), and it applies only to Rubrist. |
| **Multi-criterion customer policy (ADR-0004)** | `release-policy.ts` (287) + `candidate-policy.ts` (328). Four roles. No default average. Compensation only through `dailies/weighted-pass-rate/v1` with basis points summing to 10,000, judged by **exact BigInt fractions** (`decimalFraction`, `:227`). Policy must match the manifest order exactly. Advisory never affects the decision. | Good. "identical criterion evidence supports different explicit policies", "advisory cannot rescue", "compensates only through explicit same-unit formula". | **Moderate:** a few hundred lines, but well thought out. **Reachable only through Rubrist**: the suite provider is `z.literal('rubrist')` (`src/candidate-assessment-config.ts:35`), and there is no file-based receipt intake. |
| **Calibration-aware admission** | `calibration-policy.ts` (850) + `binary-calibration.ts` (1,084). Checks Wilson intervals, truth role and provenance, freshness, support, coverage, provider identity strength, and every trial without pooling, against vendored conformance corpora (114 cases). | Strongest test area: calibration-policy and binary-calibration-contract tests, conformance corpora. | **The most distinctive and hardest piece** (about 2,000 lines plus a shared contract with Rubrist). Its value depends entirely on Rubrist calibration artifacts existing in the wild. Oddly, candidate pass rates get **no** statistical treatment (point estimate, n=1 trial per case) while the judge's calibration gets Wilson bounds. |

**Bottom line on defensibility (ASSUMPTION).**
- The *decision semantics* are mostly a few hundred lines a competent competitor could copy in a week.
- The real moat candidates are three things that code alone doesn't capture:
  1. the coherent, written decision model (ADR-0001 to 0005 and the glossary) that a release owner or auditor can cite;
  2. the closed, conformance-tested evidence contracts shared with Rubrist;
  3. calibration-gated admission of a judge's verdicts.
- Items 2 and 3 are only valuable if Rubrist gains adoption.

---

## C. Integration surface

**What it can consume today (CURRENT):**
- **Candidates:** a shell command with `{input}` substituted after shell-quoting, or an HTTP POST with `{input}` JSON-encoded in a body template. The response is either a raw body or `{"output": string}`. One trial per case. Nothing for multi-turn, tool use, or RAG stages.
- **Judges:** exact-match, which needs `baseline_output` and is only useful for deterministic output; a generic HTTP judge, always self-reported and needing an override, with an undocumented wire contract; and a Rubrist judge in the single format (`/api/v1/judge/batch`, poll, `/assessment-receipt`; `src/rubrist.ts:301,439`).
- **Suite evidence:** Rubrist HTTP only, plus local manifest and calibration files. Receipts cannot be read from files.
- **Third-party eval tools:** none. ADR-0006 import adapters are Proposed and explicitly blocked from implementation. The only bridge is to write an HTTP judge that wraps your tool.
- **CI:** a composite GitHub Action (works; 2i has the hazards) and exit codes.
- **Not available:** a GitLab or other CI template, a pre-fetched receipt intake, Casefile, OTEL or trace intake, cost or latency gates.

**Dependence on Rubrist.**
- Every distinctive capability beyond the single-criterion gate requires a live Rubrist endpoint (CURRENT): multi-criterion policy, verified trust, calibration admission, abstention. About 62% of `src` and 57% of tests serve that path.
- Four of the ten ADRs (0007, 0008, 0009, 0010) and 18 PRs after 0.4.0 were reactions to changes in Rubrist: rename, v2 contracts, launch-baseline renumbering, vocabulary.
- Dailies' release cadence is coupled to a sibling product that isn't on npm and has no public adoption I could confirm.

**Can a Promptfoo, DeepEval, Braintrust, or LangSmith user get value today without Rubrist?** Barely (CURRENT plus ASSUMPTION).
- They get one criterion per run.
- They must write and host a judge service that re-calls their platform per item, against an undocumented contract.
- They get evidence permanently marked `self_reported` and inadmissible without a waiver.
- They get no multi-criterion policy, and a block on any single candidate error.
- What they gain over their platform's own CI assertions: tri-state exit codes, a scope label, a byte-pinned corpus, and an attempt ledger.
- That is thin compared with the setup cost. ADR-0006 option B, if accepted, would be the obvious on-ramp, and the repo itself says so (`README.md` "Bring your own eval platform").

---

## D. Onboarding and UX

**Time to first value.**
- Demo: under 1 minute, with a smooth `init`.
- First *real* gate: hours for LLM output; days or impossible for verified or suite (2j).
- `init` only scaffolds the exact-match echo demo. There is no `init --http-judge`, `--suite`, or interactive mode.

**Docs and the shipped tool disagree** (2b). The README and skill on main describe `contract`-based configs that npm 0.4.0 rejects. This is the single most damaging onboarding defect, and it is cheap to fix by cutting a release.

**Error ergonomics.**
- Config errors are raw Zod JSON arrays.
- The inconclusive-trust message doesn't name the key to set.
- The digest-mismatch error doesn't mention `dailies digest`.
- There is no `--version`.
- Exit 2 is shared by config errors and inconclusive evidence.

**Plugin skill** (`plugins/dailies/skills/release-gate/SKILL.md`).
- Strengths: well written about *behavior*. It covers trust classes, "do not override inconclusive to make it pass", and "don't commit reports".
- Weaknesses:
  - It stops at the demo. It says "the user must replace the cases, the scope description, and the candidate command" but gives no help choosing a judge for free-text output, no HTTP judge contract, and no Rubrist path.
  - It uses `npx dailies@latest init` (pinned to npm 0.4.0 in practice) and `@main` for the Action.
- In effect it is a guard-rail document, not a setup guide.

**GitHub Action** (`action.yml` + `scripts/action-run.sh`).
- Strengths: solid engineering. It detects stale reports, refuses a promote without a fresh `report.json`, and appends the summary. 11 tests cover it.
- Hazards: the defaults pin 0.4.0 while the docs describe main, and `fail-on-inconclusive: false` also swallows config errors (2i).

**Report readability.**
- Single `report.md`: good and scannable. But it doesn't say *which precedence rule* produced a block (2d, 2e).
- Suite `report.md`: verbose and misleading under failure.
  - On an infrastructure failure it shows a 0.0% pass rate and the reason "none" (2h).
  - It prints calibration "incomplete" for criteria where calibration isn't required.
  - It formats ages as raw milliseconds.
  - It has no failing-items section.
- JSON reports are complete and canonical but large (659 kB for 1,000 items; 52 kB for the 3-case calibrated example).

---

## E. Process signal

**Ratios.**
- About 2,356 lines of governance and planning docs plus 931 lines of vendored Rubrist specs, against about 1,120 lines of user-facing docs.
- 10 ADRs in 5 weeks (2026-08-22 to 09-27) for a product with 0 stars and no external issues.
- The 911-line "implementation batches" file is vendored from a three-product portfolio, and about 88% of it is about Rubrist and Casefile. Six of the post-release PRs (#11–#14, #19–#20, #22) only vendored Rubrist status into the Dailies repo.

**After 0.4.0 (2026-09-23).**
- 18 PRs in 6 days, then nothing for over two months.
- 12 of the 18 are docs only.
- The 6 code PRs are Rubrist-v2 migration, removal of v3 inspection, renames, and the 3-to-2 format consolidation. The consolidation is a real simplification, but it **adds zero new user capability**.
- None of it has been released, so main is now incompatible with npm.
- The most adoption-relevant decision, ADR-0006 (third-party intake), has sat in **Proposed** since 2026-09-22.

**Evidence of external users.**
- None found.
- 57 npm downloads a month is in the range typical of mirrors and bots (ASSUMPTION).
- GitHub: 0 stars, 0 forks, 0 watchers; every issue and PR is from the author or dependabot.
- ADR-0007, 0008, and 0010 themselves state "there are no external consumers" and "no product has users yet".

**Verdict (ASSUMPTION).** Yes, the project is over-specifying relative to users.
- Engineering rigor is high: closed schemas, conformance corpora, an invariant gate, canonical reports.
- But that rigor is being spent on internal contract churn and portfolio bookkeeping, not on the on-ramp. The plain signals of that: the on-ramp is undocumented (the HTTP judge contract), unreleased (the current format), and blocked by an open decision (ADR-0006).
- `PLAN.md` itself calls the CLI "the demand probe", and the probe has not been put in front of anyone.

---

## F. Ranked assets and weaknesses

### Five strongest assets
1. **A coherent, written decision model** (TARGET with CURRENT implementation). ADR-0001 to 0005, the glossary, and the five-row precedence truth table, implemented exactly in `src/candidate-policy.ts:239-327` and checked by exhaustive tests plus a 24-scenario invariant gate. It is rare in this category and citable by auditors and release owners.
2. **Honest-incompleteness engineering** (CURRENT).
   - Typed error kinds and retry classification.
   - Single submission of non-idempotent Rubrist submits (`policy: single_non_idempotent`).
   - Attempt ledgers with no timestamps.
   - Deterministic ordering under out-of-order completion.
   - Byte-pinned inputs and reports validated against their schemas.
   - 331 tests pass in 13 s, on CI across Node 20 and 22.
3. **Calibration-gated admission of judge evidence** (CURRENT, Rubrist-only). It refuses a criterion's verdict unless the judge's calibration on sealed, governed truth meets customer checks, per trial and without pooling, all independently re-verified. This is the one capability that is genuinely hard to copy.
4. **Customer-owned multi-criterion policy with no default averaging** (CURRENT, Rubrist-only). Blocking, advisory, and mandatory roles, plus compensation only through an explicit same-unit formula with exact rational arithmetic. Evidence is separated from policy, so the same receipt supports different policies.
5. **A low-friction CI and agent surface** (CURRENT). One-command `init`, a demo in under a minute, a well-tested composite Action that guards against stale reports, `digest --check`, and a Claude Code plugin whose skill teaches the agent not to bypass `inconclusive`.

### Five biggest weaknesses and risks
1. **Usefulness is hostage to Rubrist** (CURRENT).
   - About 62% of the code, every multi-criterion feature, and the only route to `verified` need a live Rubrist endpoint. Rubrist is not on npm and showed no adoption I could verify.
   - Four of ten ADRs and all post-release work are Rubrist churn.
   - Without Rubrist, Dailies is a single-criterion exact-match or self-reported HTTP gate.
2. **No usable on-ramp for teams already on Promptfoo, DeepEval, Braintrust, or LangSmith** (CURRENT).
   - The HTTP judge wire contract is undocumented, its evidence is permanently `self_reported` and needs a waiver, and ADR-0006 has been stuck in Proposed since 2026-09-22.
   - Exact-match is useless for free-text LLM output.
   - The likeliest adopters have no path.
3. **Shipped artifacts and docs have diverged** (CURRENT).
   - Main's README and skill document `contract`-based configs that npm 0.4.0 and the Action's default version reject ("unsupported config schema version: 1").
   - There has been no release for over two months, and the repo has been inactive since 2026-09-29.
   - A high-severity advisory on the runtime dependency zod is unpatched, with the Dependabot PR open.
4. **Decision semantics that can mislead in real use** (CURRENT).
   - `verified` means internally consistent, not authenticated: a mock earns it.
   - The baseline is an unprovenanced label, so a "regression" can be judge drift.
   - Any single candidate error, including connection-refused, gives `block` with no tolerance setting. The report doesn't say which rule fired, and the README's definition of `block` is contradicted.
   - Exit 2 merges config errors with inconclusive evidence, so `fail-on-inconclusive: false` silently passes a broken gate.
   - Candidate pass rates are single-trial point estimates with no uncertainty.
5. **Process overhead far exceeds user validation** (CURRENT signal, ASSUMPTION on the cause).
   - Governance docs outweigh user docs about 2.1 to 1. Ten ADRs and a 911-line portfolio plan sit beside 0 stars, 0 external issues, and about 57 downloads a month.
   - 187 public exports, including the internal robustness harness shipped in npm, freeze a large API surface before anyone depends on it.
   - The distinctive semantics, aside from calibration, are small enough to copy quickly. The moat is the model and the contracts, not the code, and neither has met a user yet.

---

## Friction log (exact messages)

1. `npx dailies --version` gives `error: unknown option '--version'`.
2. Published CLI with the README config shape: `dailies error: unsupported config schema version: 1; release execution requires schemaVersion 4`.
3. Corpus edited: `dailies error: input artifact digest mismatch: expected sha256:…, observed sha256:…`. There is no hint to run `dailies digest`.
4. A non-zero candidate exit is not retried: `candidate failed after 1 attempt(s): candidate command failed: Command failed: /bin/sh -c …`.
5. Block with both thresholds satisfied and no explanation line (single report).
6. Unreachable candidate URL: `block`, with `Trust: unavailable (…; no completed evidence)`.
7. HTTP judge without override: `…not admitted by the configured trust policy. Record an explicit policy override where appropriate.` The key name is not given.
8. Override set without a reason, or a typo'd key: raw Zod issue arrays printed after `dailies error:`.
9. Suite run with no provider: markdown shows a 0.0% pass rate and the reason "none". The cause appears only in nested JSON.
10. Action with `fail-on-inconclusive: false` and an invalid config: `::warning::Dailies was inconclusive: required evidence is missing…` and the step passes.
11. Suite examples and mock Rubrist are absent from the npm package, so you must clone the repo.
12. Hand-written to get anything realistic:
    - every non-demo config (flaky, scale, HTTP judge)
    - a judge server, written after reading `src/judge.ts`
    - the trust override block
