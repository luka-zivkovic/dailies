# Dailies: market and category analysis (outside view)

> **Dated analysis, not product authority.** Written on 2026-12-05 by a market-research agent for an internal review. It is market and audit context only: `PRODUCT.md` and accepted ADRs define product intent (`AGENTS.md`). Some findings were fixed later on the same branch; see the errata in [`README.md`](README.md).


Analyst: market/category agent. Date of analysis: 2026-12-05.
Scope: Category map, demand evidence, regulatory pull, and analogies, followed by answers A–E.
Labels: Product-scope claims are tagged **TARGET** (PRODUCT.md / accepted ADRs), **CURRENT** (shipped code/README), or **ASSUMPTION** (my inference). External facts carry a URL and a date. "Accessed 2026-12-05" means the page shows no date. **UNVERIFIED** marks claims I could not confirm from a primary source.

Method note: All facts below come from web search and fetches made on 2026-12-05. Many vendor pages are undated. Several items rest on secondary reporting and are marked as such. I did not invent any source. Where a search found nothing, I say "I found no evidence", which is weaker than "none exists".

---

## 0. What Dailies is (context, from the repo)

- **TARGET:** Dailies is a release gate for AI changes. It runs or coordinates paired baseline/candidate evaluation over declared evidence scopes. It keeps evidence trust classes visible (verified / deterministic / self-reported) and applies customer-owned policy. It emits `promote | block | inconclusive`, and the claim never exceeds the declared scopes. It is not an eval-authoring tool and does not sit on the serving path. (/home/user/dailies/PRODUCT.md, reviewed 2026-09-26)
- **CURRENT:** A local CLI and GitHub Action in two formats. It supports exact-match, HTTP, and Rubrist judges, a Rubrist suite with `dailies/release-policy/v1`, and tri-state reports. Generic HTTP evidence is visibly self-reported and inadmissible without a reasoned override. (PRODUCT.md "Current state")
- **Proposed only:** ADR-0006, intake of results from third-party eval platforms such as Promptfoo, DeepEval, and Braintrust. That evidence would be fixed as `self_reported` and inadmissible by default. Not approved.
- Traction signal: the npm package `dailies` had **57 downloads** between 2026-11-04 and 2026-12-03, and its latest version is 0.4.0 (published 2026-09-23). Sources: https://api.npmjs.org/downloads/point/last-month/dailies and https://registry.npmjs.org/dailies, both accessed 2026-12-05.
- `docs/positioning.md` was last verified 2026-08-22. It names only Promptfoo, DeepEval, and Braintrust as category context. **Since then the landscape has changed a lot (see §1). Several positioning claims about the wedge are now crowded (see §D).**

---

## 1. Category map as of December 2026

### 1.1 The big structural facts

1. **Eval-native tooling has consolidated into observability, data, and model vendors (2025–2026).**
   - OpenAI agreed to acquire **Statsig** for about $1.1B, all stock, announced 2025-09-02. https://techcrunch.com/2025/09/02/openai-acquires-product-testing-startup-statsig-and-shakes-up-its-leadership-team/
   - Anthropic hired the **Humanloop** founders and most of the team (TechCrunch, 2025-08-13). The Humanloop platform was sunset on 2025-09-08. https://techcrunch.com/2025/08/13/anthropic-nabs-humanloop-team-as-competition-for-enterprise-ai-talent-heats-up and https://humanloop.com/docs/changelog
   - Datadog acquired **Eppo**, announced 2025-05-05. https://www.datadoghq.com/newsroom/press-releases/datadog-acquires-eppo-to-expand-its-ai/
   - CoreWeave acquired **Weights & Biases** (2025-05-05). W&B is now part of **CoreWeave Forge**, launched 2026-09-30. https://www.hpcwire.com/aiwire/2026/09/30/coreweave-forge-launches-turning-the-ai-loop-production-run-into-a-better-model-and-agent/
   - ClickHouse acquired **Langfuse** (2026-01-16). The MIT core is retained. https://langfuse.com/blog/announcing-acquisition
   - OpenAI announced it will acquire **Promptfoo** (2026-03-09) and fold it into OpenAI **Frontier**. OpenAI says the open-source CLI continues. https://openai.com/index/openai-to-acquire-promptfoo/ **UNVERIFIED:** closing date. One non-official blog says May 2026.
   - Cisco completed its acquisition of **Galileo** on 2026-05-22. It is being folded into Splunk Observability (AI Agent Monitoring). https://www.cisco.com/site/us/en/about/corporate-development/acquisitions/galileo/index.html
   - Dynatrace agreed to acquire **Arize** for $915M (announced 2026-08-13). The deal closed on 2026-10-01. Phoenix (OSS) and AX continue. https://www.dynatrace.com/news/press-release/dynatrace-to-acquire-arize/ and https://www.itpro.com/uk/business/acquisition/dynatrace-acquires-observability-firm-arize-in-usd915m-deal
2. **The independents that remain are well funded and expanding into "agent platform" territory.**
   - **Braintrust** raised an $80M Series B at an $800M valuation, led by Iconiq (2026-02-17). Customers include Notion, Replit, Cloudflare, Ramp, and Dropbox. https://siliconangle.com/2026/02/17/braintrust-lands-80m-series-b-funding-round-become-observability-layer-ai
   - **LangChain/LangSmith** raised a $125M Series B at a $1.25B valuation (2025-10-20). https://langchain.com/blog/series-b It then raised a $300M Series C at a $3B valuation led by CapitalG in mid-November 2026. Secondary reports only, and they disagree on the exact day. https://www.citybiz.co/?p=933425 and https://aiweekly.co/alerts/langchain-hits-3b-valuation-on-300m-series-c-led-by-capitalg
   - **Patronus** raised a $50M Series B (2026-06-25) and is pivoting toward simulated "digital world models" for agents. https://techcrunch.com/2026/06/25/patronus-ai-lands-50m-to-build-digital-worlds-that-stress-test-ai-agents/
   - **Confident AI (DeepEval):** the only round I found is the $2.2M YC W25 seed (2025). https://ycombinator.com/companies/confident-ai
3. **Analysts now treat this as two adjacent categories.**
   - Gartner published its inaugural **Market Guide for AI Evaluation and Observability Platforms (AEOP)** on 2026-02-02. https://www.comet.com/site/blog/gartner-market-guide-february2026/
   - Gartner published its first **Magic Quadrant for AI Governance Platforms** in June 2026. OneTrust's citation dates it 2026-06-16. Leaders are IBM, ServiceNow, and Truyo. Credo AI, ModelOp, Monitaur, OneTrust, and Airia are Visionaries. https://onetrust.com/resources/gartner-magic-quadrant-for-ai-governance-platforms-2026-report/ (secondary on placements)
   - **Dailies sits in the seam between these two categories.**
4. **Release and delivery vendors are moving into AI release in 2026.** These are Harness, LaunchDarkly, Dynatrace, Microsoft, and AWS; details are in §1.3.

### 1.2 Player-by-player table

Legend for the five Dailies-relevant properties:
- **Gate:** blocks a release or merge natively.
- **E≠F:** distinguishes "evaluator failed" from "product failed" in the decision.
- **Tri:** has a third outcome (inconclusive/review/pause).
- **Prov:** evidence provenance/trust classification.
- **Audit:** decision audit trail.

"Doc-silent" means the official docs I read do not address it. That is not proof of absence.

| Player | Status Dec 2026 | Gate | E≠F | Tri | Prov | Audit | Evidence |
|---|---|---|---|---|---|---|---|
| **Promptfoo** (OpenAI) | Acquisition announced 2026-03-09; OSS MIT continues; Enterprise is quote-based; maps findings to OWASP/NIST/EU AI Act | Yes (exit 100 on failure or pass rate below `PROMPTFOO_PASS_RATE_THRESHOLD`; exit 1 for other errors) | Partial: JSON `stats` keeps `successes`, `failures`, `errors` separately, **but the official CI/CD gate examples check only `failures`** | No | No | Enterprise "reporting" | https://www.promptfoo.dev/docs/usage/command-line/ and https://www.promptfoo.dev/docs/integrations/ci-cd/ (both last updated 2026-11-21); https://promptfoo.dev/model-security/ |
| **DeepEval / Confident AI** | Seed-stage; OSS pytest-native; A/B regression dashboard | Yes (pytest exit) | `ignore_errors` flag (default off); third-party claims a timeout marks the test failed (UNVERIFIED) | No | No | Test-run reports | https://deepeval.com/docs/evaluation-flags-and-configs ; https://www.confident-ai.com/docs/llm-evaluation/dashboards/ab-regression-testing |
| **Braintrust** | $80M Series B; Loop agent; Patterns ingests Datadog, Langfuse, LangSmith, and Arize sources (Dec 2026); enterprise read audit logs (Nov 2026); Terraform provider GA | Yes (eval-action; non-zero exit if an eval throws; custom reporters for pass/fail) | **Null scores ("Skip") are excluded from aggregates**; scorer errors fail the scorer | No | Experiments are immutable snapshots; no trust classes | Enterprise audit logs | https://docs.braintrust.dev/evaluate/run-in-ci ; https://docs.braintrust.dev/evaluate/llm-as-a-judge ; https://docs.braintrust.dev/changelog (accessed 2026-12-05); pricing https://www.braintrust.dev/pricing (Pro $249/mo, usage on GB and scores, unlimited seats) |
| **LangSmith** | Series C at $3B (Nov 2026); rebuilt around an **agent registry** with owner, immutable ID, and type (2026-11-16) | Via CI patterns | Doc-silent | No | Agent record ties traces, evals, and deployments | IdP-based audit is **roadmap** | https://www.langchain.com/blog/we-rebuilt-langsmith-around-the-agent ; https://unite.ai/langchain-rebuilds-langsmith-around-a-unified-agent-record (2026-11-16); pricing https://www.langchain.com/pricing ($39/seat Plus) |
| **Arize (Phoenix/AX)** → Dynatrace | Closed 2026-10-01 | Guidance only | **Guidance says yes:** "distinguish a failing system from an evaluator that could not run" | **Guidance says SHIP/HOLD/REVIEW**; "missing or invalid evidence produces REVIEW … does not silently pass" | Guidance only | Guidance: record must show "which evidence authorized its deployment" | https://arize.com/resources/evalops/ (last reviewed 2026-09-22); https://arize.com/glossary/evaluation-gating/ |
| **Galileo** → Cisco/Splunk | Closed 2026-05-22 | No release gate described | — | — | — | — | Cisco page above |
| **Patronus** | Series B; simulation environments | No | — | — | — | — | TechCrunch above |
| **W&B Weave** → CoreWeave Forge | Online evals in preview | No | — | — | — | — | https://www.coreweave.com/companies/weights-and-biases |
| **Humanloop** | Shut down 2025-09-08 | — | — | — | — | — | Humanloop changelog |
| **OpenAI platform** | Trace grading and Evals; **graders being deprecated**; Frontier (2026-02-05) includes "Evaluation and Optimization" | No native release gate | — | — | — | Frontier page silent on audit | https://developers.openai.com/api/docs/guides/graders ; https://openai.com/index/introducing-openai-frontier/ |
| **Anthropic Console** | Evaluation tool (side-by-side, test-case generation); Workbench (legacy) shut down 2026-08-17 | No | — | — | — | — | https://platform.claude.com/docs/en/test-and-evaluate/eval-tool |
| **Google Vertex Gen AI Eval** | GenAI client in Preview; eval module GA; docs moving under "Gemini Enterprise Agent Platform" | No | — | — | — | — | https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models/evaluation-overview (accessed 2026-12-05) |
| **Inspect (UK AISI + Meridian Labs)** | Active OSS | Eval-level fail | **Yes:** `fail_on_error` (bool or fraction), `retry_on_error`, `score_on_error`; errors are kept separate from scores | No | Rich eval logs | Logs | https://inspect.aisi.org.uk/errors-and-limits.html |
| **Harness AI Evals** (Agent DLC) | Launched 2026-07-21 (beta) | **Yes, native "Eval Runner" pipeline step**: domain suites block, master suites are advisory | Doc-silent | No (pass/fail per suite) | No | **"RBAC, OPA governance, and audit trails"**; "audit trails on who changed what threshold and when" | https://sdtimes.com/ai-sdlc/introducing-harness-agent-dlc-new-capabilities-for-the-ai-agent-development-lifecycle/ ; https://www.harness.io/blog/introducing-ai-evals (2026-07-21, updated 2026-10-05); https://developer.harness.io/ai-evals/guides/overview-2 ; OSS https://github.com/harness/harness-evals (Apache-2.0; exit 0/1/2; `None` score skips a case from aggregation) |
| **LaunchDarkly AgentControl** (formerly AI Configs) | Guarded rollouts for AI configs (Jul 2025); judge scores become rollout metrics; **Release Autopilot** for AI-written code GA 2026-11-16 | Runtime guarded rollout (auto-rollback or pause) | Doc-silent | Pause when not opted into rollback | No | Doc-silent | https://launchdarkly.com/docs/guides/experimentation/shipping-llm-changes ; https://launchdarkly.com/docs/api/agentcontrol ; https://launchdarkly.com/blog/introducing-release-autopilot/ (2026-11-04) |
| **Statsig** (OpenAI) | AI Evals rebranded "Agent Experimentation"; **UNVERIFIED** that it is not accepting new customers (search snippet only) | Pre-release offline evals | — | — | — | — | https://docs.statsig.com/ai-evals/overview |
| **Eppo / Datadog** | Datadog LLM Experiments can run in CI against a baseline, with repeated runs | CI pattern, no documented blocking gate | — | — | — | — | https://docs.datadoghq.com/llm_observability/experiments/ |
| **Optimizely** | Opal agents for experimentation workflow; **I found no LLM-eval/release-gate feature** | — | — | — | — | — | https://www.optimizely.com/insights/blog/AI-experimentation/ |
| **Argo Rollouts** | Mature OSS | Yes | **Yes**: an `Error` measurement phase with `consecutiveErrorLimit` (default 4) | **Yes**: "Completed runs are considered Successful, Failed, or Inconclusive" → continue, abort, or pause | — | k8s events | https://argo-rollouts.readthedocs.io/en/latest/features/analysis/ |
| **Kayenta / Spinnaker** | Since 2018 | Yes | Nodata groups do not penalize | **Pass / marginal / fail**; marginal "can trigger a human approval path" | — | — | https://cloud.google.com/blog/products/gcp/introducing-kayenta-an-open-automated-canary-analysis-tool-from-google-and-netflix (2018-04-10); https://spinnaker.io/docs/guides/user/canary/judge |
| **Dynatrace Site Reliability Guardian** | Existing release validation | Yes | **Has an `error` status distinct from `fail`** | info / pass / warning / fail / error | — | Yes | https://docs.dynatrace.com/docs/deliver/site-reliability-guardian (accessed 2026-12-05) |
| **Microsoft Foundry** | Evaluations, monitoring, and tracing GA via Foundry Control Plane; GitHub Action for agent evals; **published "Agent Release Decision Record" guidance with Pass/Review/Block** (2026-09-24) | GitHub Action (report); the gate pattern is guidance | Guidance: deterministic evidence takes precedence; judges must be calibrated | **Pass/Review/Block (guidance)** | Record includes evaluator config versions | Guidance | https://learn.microsoft.com/azure/ai-foundry/how-to/evaluation-github-action ; https://techcommunity.microsoft.com/blog/-/beyond-agent-scores-building-consequence-aware-release-gates/4559709 |
| **AWS Bedrock AgentCore Evaluations** | GA 2026-03-31; on-demand mode "supports regression testing in CI/CD" | CI pattern | — | — | — | — | https://aws.amazon.com/about-aws/whats-new/2026/03/agentcore-evaluations-generally-available |
| **ServiceNow AI Control Tower** | Evaluation Suite (150+ customers, ~1M interactions); Traceloop acquisition; Gartner MQ Leader | Approvals for AI assets (e.g., MCP servers); **no pre-deploy eval gate described** | — | — | Wants to **capture** evidence produced elsewhere | **Strong "procedural proof"** | https://newsroom.servicenow.com/press-releases/details/2026/ServiceNow-expands-AI-Control-Tower-to-discover-observe-govern-secure-and-measure-AI-deployed-across-any-system-in-the-enterprise/default.aspx (2026-05-05); https://siliconangle.com/2026/10/17/servicenow-ai-control-tower-selling-a-penthouse-while-building-the-frame/ |
| **Kosli** (software change evidence) | $10M Series A co-led by Deutsche Bank CVC (2025-03-20); "governance infrastructure for AI-assisted software delivery" (2026-05-15); Rego policies over attestations; co-chairs FINOS SDLC Common Controls WG with Deutsche Bank and Morgan Stanley | Yes (software) | n/a | compliant / non-compliant | **Attestation trails** | **Cryptographic evidence chains** | https://www.kosli.com/press/kosli_secures_10_million_series_a_funding_to_transform_software_delivery_governance/ ; https://tools.prnewswire.com/en-us/live/20813/release/20260515EN60727 |
| **Openlayer** | $14.5M Series A (2025-05-14); "AI governance and observability"; in the Gartner AEOP guide | Must-pass tests per commit (third-party description) | — | — | Compliance mapping (EU AI Act, ISO 42001, NIST) | — | https://siliconangle.com/2025/05/14/openlayer-raises-14-5m-help-developers-assess-improve-ai-model-performance |
| **Micro-OSS gates** (2025–26) | `statgate` (SHIP/BLOCK/INCONCLUSIVE, exit 0/1/2, BCa bootstrap non-inferiority, 3 stars); `llm-release-governor` (ALLOW/BLOCK/REQUIRE_OVERRIDE, override with reason and expiry, audit JSONL; v0.1.0 2026-05-07); "AIGov Core" (audit ledger plus release gate, HN 2026-12-02); several more Show HNs with 1–3 points | Yes | statgate exits 3 on tool failure, but it "trusts whatever scores your evals produce" | **Yes** | No | Some | https://github.com/yashchimata/statgate ; https://pypi.org/pypi/llm-release-governor/json ; HN items 48995760, 50728247, 46826745 |

### 1.3 Reading the table

- **Gating is commodity.** Every serious tool gates CI. Harness, Microsoft, and AWS now ship eval gates inside the delivery platform.
- **The tri-state outcome is not novel.**
  - Progressive delivery already has it: Kayenta since 2018, Argo `Inconclusive`, Dynatrace `error`.
  - In 2026, three large vendors published the **SHIP/HOLD/REVIEW or Pass/Review/Block** pattern as best-practice guidance: Arize on 2026-09-22 and Microsoft on 2026-09-24. A third source is an IETF individual draft (see §2.3).
- **The "evaluator failed ≠ product failed" principle is published guidance, not a shipped AI-eval product feature.** Inspect's error handling, Argo/Dynatrace's error phases, and Arize's guidance all express it. In the mainstream AI eval products, I found the opposite pattern. Promptfoo's CI examples gate only on `failures`. Braintrust excludes null scores from aggregates. harness-evals skips `None` from aggregation.
- **Trust classification of evidence by producer** (verified / deterministic / self-reported): **I found no vendor shipping this.** The closest items are LangSmith's agent record, Kosli's attestation trails (software only), and the IETF draft's requirements.

---

## 2. Demand evidence for Dailies' specific wedge

### 2.1 Strong evidence FOR the wedge

**(a) Regressions shipped despite green evals, at a frontier lab**
- Anthropic's postmortem (2026-04-23) covered three Claude Code changes made between March and April 2026. https://www.anthropic.com/engineering/april-23-postmortem
  - Anthropic writes that "neither our internal usage nor evals initially reproduced the issues."
  - On the system-prompt change: "after multiple weeks of internal testing and no regressions in the set of evaluations we ran, we felt confident". A broader ablation set later found "a 3% drop for both Opus 4.6 and 4.7."
  - Commitments include "a broad suite of per-model evals for every system prompt change" and "new tooling to make prompt changes easier to review and audit". They also include "soak periods, a broader eval suite, and gradual rollouts."
  - **Relevance:** This is exactly a *scope* failure, a narrow eval set read as a general claim. It supports TARGET principle 7 ("A decision claim never generalizes beyond the declared evidence scopes").
- InfoWorld (Matt Asay, 2026-05-04) said: "Anthropic, of all companies, just shipped three quality regressions in Claude Code that its own evals didn't catch". He urged teams to "make regression a release gate, instead of a release report." https://www.infoworld.com/article/4166247/improving-ai-quality-through-better-evaluations.html

**(b) Survey data: passing evals does not prevent customer-facing failures.** These are small, self-selected samples, so treat them as directional.
- VB Pulse, October 2026 (n=106 qualified). https://venturebeat.com/vb-pulse-agentic-reliability-and-evals-report-october-2026
  - Among organizations that run pre-deployment evals, "42% report at least one such failure in the past 12 months", and in 49% of those the worst case reached customers.
  - Platforms in use: Anthropic Claude Console 57%, OpenAI platform 43%, custom in-house 31%, LangSmith 15%, Confident AI 11%, Datadog 8%, Braintrust 5%, Langfuse 5%.
  - 26% cite "Cost of evaluations" as the most influential selection factor.
- VB Pulse, November 2026 (n=107). https://venturebeat.com/vb-pulse-agentic-reliability-and-evals-report
  - **79%** say they deployed something that passed internal evals and then caused a customer-facing failure. The figure jumped from 41%, which suggests a noisy instrument.
  - Failure rates did not differ significantly across scoring methods: human, code, or AI graders.
  - **60% of those working toward automated deployment say they first need "an agreed, written evaluation pass rate."**
  - Respondents use about 3 tools on average. **74% plan to adopt a new, additional, or replacement platform within 12 months.**
  - Primary platforms: Claude Console 40%, OpenAI 21%, LangSmith 19%, in-house 8%, Braintrust 5%.

**(c) Judge nondeterminism makes gates flaky, and teams then bypass them.** These are practitioner blogs of unverifiable provenance; treat as anecdote.
- Ethan Walker (DEV, Jul 14, year from footer 2026) gated CI on six eval frameworks. https://dev.to/ethanwritesai/we-gated-ci-on-six-open-source-llm-eval-frameworks-only-two-survived-the-merge-queue-5elf
  - "the judge scored the same unchanged output 0.83 on Friday and 0.78 on Monday"
  - The gate "blocked fourteen PRs and a release over a weekend"
  - "Every judge-based gate I ran drifted near its threshold at least once"
  - Only Promptfoo and DeepEval survived, with judges kept *out* of the blocking path.
- Gabriel Anhaia (DEV, Apr 29, year not shown) wrote: "Most eval libraries will happily print one as 84% and the other as 81% with no uncertainty interval … Pass rate without agreement rate is theatre." https://dev.to/gabrielanhaia/every-llm-eval-library-has-the-same-bug-stochastic-judges-used-as-deterministic-oracles-16o8
- Ethan Walker again (DEV, May 26). An 85% gate let a 91% pass-rate release ship, which led to 14 customer escalations. The judge-versus-human kappa was 0.47. https://dev.to/ethanwritesai/promptfoo-is-a-ci-gate-not-an-eval-framework-treating-it-like-one-cost-us-4200-2i67
- Ask HN (2026-08-25): multi-step agents "turns into flaky LLM judges, slow test runs, or snapshot diffs." https://news.ycombinator.com/item?id=49430207 (1 point, 1 comment, so low engagement)

**(d) Judge or infrastructure failure silently becomes a score.** This is the most Dailies-specific evidence.
- **lightspeed-core/lightspeed-evaluation PR #216** (opened 2026-04-16, merged 2026-06-04). https://github.com/lightspeed-core/lightspeed-evaluation/pull/216
  - The PR says: "GEval metrics silently convert None scores to 0.0 without warning when LLM judge evaluation fails". The listed causes are rate limiting, timeouts, invalid judge JSON, exhausted quota, and network failures.
  - The fix *warns*. It still does not separate the state into its own category.
- **OpenAI Evals API** (community post, 2025-10-07): "Eval runs started via the API can have some (many!) of their tests fail due to exceeding the rate limit … the developer has no control as to the timing." https://community.openai.com/t/eval-runs-failing-due-to-rate-limit/1361392
- **Promptfoo's official CI/CD docs** (updated 2026-11-21) define separate `failures` and `errors` counts. Their Jenkins and GitHub Actions gate examples check only `failures`. https://www.promptfoo.dev/docs/integrations/ci-cd/
  - **ASSUMPTION:** a team copying those examples would not block on grader errors. Note that the CLI itself returns exit 1 for "any other error". The CLI docs do not say how per-test grader errors count. https://www.promptfoo.dev/docs/usage/command-line/
- **Braintrust:** "skipped cases are excluded from score aggregates instead of counting against the average." https://docs.braintrust.dev/evaluate/llm-as-a-judge (accessed 2026-12-05)
- **harness-evals:** "A metric can return None to skip a case, which excludes it from aggregation." https://github.com/harness/harness-evals
- Erik Hill, "Distinguishing wrong from absent" (DEV, Jul 21): "An eval board has to tell a wrong answer from an absent one; miss that and you're scoring the provider's uptime, not the model." https://dev.to/agentdev9/distinguishing-wrong-from-absent-57ep

**(e) Eval results are not comparable across tools.**
- IBM Research on EveryEvalEver (2026-07-23). https://research.ibm.com/blog/every-evaluation-ever
  - "Nominally identical evaluations can produce scores up to 20 percentage points apart."
  - Results are translated from **31 evaluation formats**.
  - "Providers disclosed the serving platform only 2% of the time and generation settings like temperature less than 25% of the time."
- The OpenTelemetry `gen_ai.evaluation.result` event is still in "Development" status, and the GenAI conventions moved to their own repo in 2026. https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-events/

**(f) The organizational question "why was this AI change approved?"**
- SiliconANGLE/theCUBE Research (Dave Vellante, 2026-10-17) interviewed 15 ServiceNow customers. https://siliconangle.com/2026/10/17/servicenow-ai-control-tower-selling-a-penthouse-while-building-the-frame/
  - **12 of 15 "identified a model-specific evidence gap"**: validation records, lineage, bias, drift, and AI-specific regulatory artifacts.
  - Technical evidence is "most often generated by alternative platforms" and "has to return to Control Tower as evidence."
  - The sample is small and leans toward the ServiceNow installed base.
- InformationWeek (Pam Baker, 2026-11-30) on forced model deprecations. https://www.informationweek.com/machine-learning-ai/cios-the-ai-model-you-validated-is-already-scheduled-to-die
  - "AI providers control when models retire, but enterprises bear the cost of replacing them."
  - Anthropic commits to at least 60 days' notice.
  - Practitioners recommend "release gates," pinned versions, and shadow comparisons.
  - It notes that EU high-risk obligations in Dec 2027 may require documentation across several model replacements.
- Braintrust (Nov 2026 changelog): "Editors now warn when a model is nearing retirement or has retired." https://docs.braintrust.dev/changelog

### 2.2 Evidence AGAINST the wedge, or that weakens it

1. **The incumbent "eval tool" is the model vendor's console plus in-house scripts, not a gate product.**
   - VB Pulse November 2026: primary platforms are Claude Console 40%, OpenAI 21%, in-house 8%.
   - Low adoption of dedicated eval tools means low willingness to pay for yet another layer. (Same VB Pulse URLs.)
2. **The practitioner workaround is cheap.** Block only on deterministic checks and keep LLM judges advisory.
   - Walker: "deterministic checks that return an exit code in seconds, with LLM-as-judge scores kept as non-blocking signals."
   - Harness's own model does the same: blocking domain suites plus advisory master suites.
   - **ASSUMPTION:** this pattern removes most of the "judge outage flips the gate" pain without a new product.
3. **Failures are a coverage and representativeness problem more than a decision-logic problem.**
   - VB Pulse November: failure rates did not differ by scoring method.
   - The Anthropic regressions were missed because the eval *set* was narrow, not because a gate mis-aggregated.
   - A better decision layer would have produced an honest "promote, on these scopes only". It would not, by itself, have caught the bug.
4. **Thresholds are "good enough" for many teams.**
   - Promptfoo's default threshold is 100% pass (no failures allowed), with `PROMPTFOO_PASS_RATE_THRESHOLD` to relax it. https://www.promptfoo.dev/docs/usage/command-line/
   - Every vendor tutorial treats threshold plus baseline as the solution. Examples: OpenRouter's CI-gating tutorial https://openrouter.ai/blog/tutorials/how-to-gate-pull-requests-on-llm-evals-in-ci/ and Braintrust's "merges block automatically when scores drop below your threshold".
   - I found **no** practitioner writing "we needed a tri-state, trust-classified gate and could not get one." Demand is expressed as symptoms (flakiness, silent zeros, unexplained approvals), not as a request for this product shape.
5. **"Inconclusive" can be read as friction.** Walker's central point is that a flaky gate "trains teams to force-merge past it". An honest `inconclusive` that fires often could get the same treatment unless it comes with a cheap resolution path. This matches the hypothesis already listed in positioning.md: "Release owners can understand and act on inconclusive."
6. **Builders are many, attention is little.** HN Show HNs for AI release gates in 2025–26 almost all have 1–3 points: statgate, AIGov Core, a causal release gate, release-gate CLI, PromptProof. This is evidence that the problem is visible to builders but has not yet produced a pull-market or breakout.
7. **The dominant spending pattern is observability.**
   - Braintrust's Series B was explicitly to "become the observability layer for AI".
   - Acquirers were observability and data companies: Dynatrace, Cisco/Splunk, Datadog, ClickHouse, and CoreWeave.
   - Release gating rides inside those platforms rather than being bought standalone.

### 2.3 Emerging "standards" signals (both validation and loss of uniqueness)

- **IETF Internet-Draft** "Claim-Preserving Exchange of AI Evaluation Evidence" (draft-abak-ai-evaluation-claim-preservation-00, 2026-09-23). It is an individual submission with no IETF standing. https://datatracker.ietf.org/doc/html/draft-abak-ai-evaluation-claim-preservation-00
  - "Non-execution, invalidation, error, inconclusive outcome, and absence of evidence MUST NOT silently become a measured pass."
  - A consumer threshold "MUST NOT [be described] as the original evaluator's verdict."
  - "Recorded samples, unexecuted samples, errors, exclusions … MUST NOT disappear."
  - "A declared container digest or model hash MUST NOT be presented as proof that those bytes executed."
  - This is nearly a restatement of Dailies' principles 1, 2, 4, and 7 and ADR-0001/0006 reasoning, written by an unaffiliated author.
- The EveryEvalEver schema (IBM, Hugging Face, TU Munich) is the closest common result format. It has converters only for Inspect, HELM, and lm-eval-harness. Source: the IBM blog above.

---

## 3. Regulation and governance pull (precise as of 2026-12-05)

| Regime | What is in force or imminent | What it actually requires that touches "why was this AI change released" | Pull strength for Dailies (ASSUMPTION) |
|---|---|---|---|
| **EU AI Act** (Reg. 2024/1689) as amended by the **Digital Omnibus on AI, Regulation (EU) 2026/1744** (OJ L 2026/1744, published 2026-07-24; Council final approval 2026-06-29) | **Annex III stand-alone high-risk: from 2027-12-02** (was 2026-08-02). **Annex I product-embedded: from 2028-08-02** (was 2027-08-02). Art. 50 transparency has applied since 2026-08-02. The watermarking grace period for legacy systems ends 2026-12-02. A new Art. 5 prohibition (NCII/CSAM generation) applies from Dec 2026. | **Art. 12(1):** high-risk systems "shall technically allow for the automatic recording of events (logs) over the lifetime of the system," including for identifying a "substantial modification." **Art. 43(4):** a substantially modified high-risk system "shall undergo a new conformity assessment," but "changes … pre-determined by the provider … shall not constitute a substantial modification." The substantive obligations (risk management, Annex IV documentation, post-market monitoring) are unchanged; only the dates moved. | **Medium-later.** It creates a real need for a record of change, the evidence behind it, and whether it stayed within predetermined bounds. The binding date is 12–20 months out, and many GenAI apps are not high-risk. |
| **FDA PCCP** (FD&C Act §515C via FDORA; final guidance for AI-enabled devices, FR notice 2024-12-04) | In force | A PCCP describes planned modifications, the "methodology to develop, validate, and implement" them (the modification protocol), and an impact assessment. This is structurally a customer-owned, pre-declared release policy with evidence. | **Narrow.** Only 43 of 794 AI-enabled devices authorized 2023–2025 (5.4%) had PCCPs. CRS (June 2026) says FDA "does not appear to have authorized … any generative AI-enabled device"; CDRH released a genAI discussion paper in Aug 2026. Too early for LLM-based products. |
| **US banking MRM** | **SR 11-7 was superseded by SR 26-2 / OCC Bulletin 2026-13 on 2026-04-17** | OCC 2026-13: "Generative AI and agentic AI models are novel and rapidly evolving. As such, they are not within the scope of this guidance." The agencies "plan to issue in the near future a request for information" on AI, including GenAI and agentic AI. | **Weaker than vendor blogs claim.** GenAI is explicitly *out* of MRM-guidance scope for now. Banks must still apply "broader risk management and governance." An RFI is pending (I found no issuance). |
| **ISO/IEC 42001:2023** (certifiable AIMS) | Voluntary; certifications growing | Annex A includes AI system verification and validation and deployment controls. **UNVERIFIED** exact control text (the standard is paywalled; vendor paraphrases describe pre-deployment validation evidence). | **Medium.** Certification creates auditors who ask for V&V and deployment evidence. Uptake is still small: BSI issued its 50th certificate on 2026-10-21, and a vendor tracker counts 328 public certificates as of 2026-11-24. |
| **NIST AI RMF** | Voluntary; "AI RMF 1.0 is being revised"; GenAI Profile (AI 600-1, 2024-07-26) not revised (I found no revision) | Govern/Map/Measure/Manage; measurement and documentation expectations | **Low-direct.** Useful as a mapping vocabulary. |
| **NAIC AI Model Bulletin** (insurance) | Adopted by about 23 states plus DC per the NAIC tracker (as of 2026-05-01) | A documented AI program with "verification and testing methods"; principle-based. Holland & Knight (2025) notes "there does not yet appear to be significant enforcement." | **Low-medium.** It supports a documentation story, not a hard trigger. |
| **Colorado AI Act** | SB 24-205 was effectively **replaced by SB 26-189** (passed 2026-05-09; effective 2027-01-01). It shifts "toward targeted consumer disclosures" and away from impact assessments. xAI litigation reportedly stayed enforcement (UNVERIFIED current status). | Disclosure, explanation, and correction; 3-year record retention | **Low.** |
| **Financial-services consortia** (FINOS AI Governance Framework v2.0, Nov 2025) | Voluntary | A 2026 FINOS "governance-as-code" pipeline includes a "CI/CD build gate" and "AI Evaluation" steps | **Channel, not mandate.** Kosli already co-chairs a FINOS controls working group with Deutsche Bank and Morgan Stanley. |

Sources for the table:
- EU: https://eur-lex.europa.eu/eli/reg/2026/1744/oj ; https://www.eeas.europa.eu/delegations/chile/artificial-intelligence-council-gives-final-green-light-simplify-and-streamline-rules_en ; https://labs.cloudsecurityalliance.org/research/csa-research-note-eu-ai-act-omnibus-vii-deadline-delay-20260/ ; Art. 12 https://artificialintelligenceact.eu/article/12/ ; Art. 43 https://artificialintelligenceact.eu/article/43/
- FDA: https://www.govinfo.gov/content/pkg/FR-2024-12-04/html/2024-28361.htm ; https://www.raps.org/resource/study-finds-low-pccp-utilization-among-ai-enabled-devices.html (2026-05-29); https://www.everycrsreport.com/reports/IF13245.html (2026-06-10)
- Banking: https://www.federalreserve.gov/supervisionreg/srletters/SR2602.htm ; https://www.occ.gov/news-issuances/bulletins/2026/bulletin-2026-13.html
- ISO: https://www.bsigroup.com/en-US/insights-and-media/media-center/press-releases/2026/november/bsi-awards-its-50th-iso-iec-42001-certificate/ ; https://xtrace.ai/iso-42001
- NIST: https://www.nist.gov/itl/ai-risk-management-framework
- NAIC: https://content.naic.org/sites/default/files/legal-adoption-map-ai-model-bulletin.pdf ; https://www.hklaw.com/en/insights/publications/2025/05/the-implications-and-scope-of-the-naic-model-bulletin
- Colorado: https://www.consumerfinancemonitor.com/2026/05/12/colorado-rewrites-its-landmark-ai-law-unpacking-sb-26-189-and-what-it-means-for-businesses/ ; https://chambers.com/practice-guides/guides/artificial-intelligence-2026/usa-colorado/trends-and-developments
- FINOS: https://www.finos.org/blog/finos-ai-governance-framework-v2.0-addressing-agentic-ai-risks-in-a-rapidly-evolving-landscape ; https://ai.finos.org/governance-as-code/

**Net regulatory read (ASSUMPTION):** No regime in force today *requires* a tri-state, scope-bound AI release record for typical LLM apps. The pull is anticipatory, coming from the EU Annex III date (Dec 2027), ISO 42001 audits, and second-line risk in banks and insurers without a hard MRM mandate. Regulation is a **tailwind for selling to risk/compliance**. It is not a trigger that forces purchase in the next two to three quarters. The old framing "SR 11-7 demands this" is now **wrong for GenAI** because of the SR 26-2 scope carve-out.

---

## 4. Analogies from software release and change evidence

| Analogy | What existed | Who won and why | Lesson for Dailies (ASSUMPTION) |
|---|---|---|---|
| **Automated canary analysis** | Kayenta (Netflix/Google, open source 2018-04-10) did baseline-vs-canary statistics with pass/marginal/fail and a human-approval path. Argo Rollouts has Successful/Failed/**Inconclusive** plus **Error** with `consecutiveErrorLimit`. Dynatrace SRG has pass/warning/fail/**error**. Harness CV uses ML baselines. | The **delivery platform that owned the enforcement point** won: Spinnaker, Argo, Harness, Dynatrace. Canary analysis did not become a standalone company category. | Tri-state plus error semantics is a *feature* of whoever owns the pipeline. A standalone decision engine gets absorbed unless it owns something the platforms do not: evidence semantics across producers, or the audit artifact. |
| **Supply-chain attestations** (SLSA, in-toto, Sigstore) | Open formats and free signing. npm provenance was introduced in April 2023 (https://github.blog/2023-04-19-introducing-npm-package-provenance/). The US government mandate came through OMB M-22-18 (2022-09-14) and the CISA Secure Software Development Attestation Form (2024-03-11). | Standards became free infrastructure. Money went to **Chainguard**, which sells trusted *artifacts* with attestations built in: $356M Series D at $3.5B (2025-04-23, https://fortune.com/2025/04/23/exclusive-chainguard-secures-356-million-series-d-as-valuation-soars-to-3-5-billion/). It also went to registries and platforms (GitHub, npm) that **distributed** verification by default. Adoption accelerated when a buyer (the US government) required an attestation. | An evidence *format* (trust classes, scope binding) should be open and producer-adopted, since ADR-0006 option D implies producer cooperation. The money is in (a) the trusted outcome or artifact or (b) default distribution. A government or auditor requirement for the artifact is what made the category. |
| **Change-approval automation** | ServiceNow DevOps Change Velocity uses pipeline evidence plus change approval policies to auto-approve, auto-reject, or route to manual approval (https://www.servicenow.com/docs/r/zurich/it-service-management/devops-change-velocity/dev-ops-change-acceleration.html). Kosli is evidence-chain plus Rego compliance for banks. | **ServiceNow** won because it owns the **system of record the auditor reads**. **Kosli** is a credible startup path because it went deep with a bank design partner and investor (Deutsche Bank) and co-authored an industry controls standard (FINOS). | Dailies' decision record must land in the system of record (ServiceNow, IBM, Jira). Fastest credibility comes from co-authoring the controls vocabulary with one or two regulated design partners. |
| **Policy-as-code decision layer** | OPA (CNCF graduated) | OPA became ubiquitous, but the commercial company **Styra did not capture the value**. Its OPA maintainers joined Apple in August 2025, and the commercial products' future was uncertain (https://cloudnativenow.com/features/apple-buys-styra-brains-opa-remains-open/). | A *pure* decision engine, even an excellent one, tends to commoditize. Dailies' policy evaluation alone is not a business; evidence semantics plus the audit artifact plus distribution might be. |

---

## A. What category Dailies is actually in

**Today, functionally (CURRENT):** It is a CI eval gate. Buyers will file it next to Promptfoo, DeepEval, the Braintrust eval-action, and now Harness AI Evals, the Foundry GitHub Action, and AgentCore on-demand evals. That is the shelf where people look for "LLM CI gate", whether or not Dailies wants to be there. At 57 npm downloads a month it is pre-category.

**Where it actually sits (TARGET vs market):** In the seam between Gartner's two 2026 categories.
- **AI Evaluation and Observability Platforms** produce technical evidence: Braintrust, LangSmith, Arize, Galileo, Comet/Opik, Openlayer.
- **AI Governance Platforms** own procedural proof and the system of record: IBM, ServiceNow, Truyo, Credo AI, ModelOp.
- Release and delivery platforms (Harness, LaunchDarkly, Argo, Dynatrace SRG) own the enforcement point.
- Dailies' TARGET job of *turning heterogeneous evaluation evidence into a scope-bound, auditable release decision* is the missing joint among those three.

**Categories it could plausibly define (ASSUMPTION):**

1. **AI change control (or "AI release evidence").** This is the decision record for changes to AI systems: prompts, models, agents, retrieval, and forced model migrations. It is what ServiceNow DevOps Change and Kosli are for software, but with AI-specific semantics (trust class, scope, judge failure ≠ product failure, paired comparison).
   - **Buyer persona:** The AI/ML platform lead or staff engineer who owns promotion of AI changes, the "release owner" in PRODUCT.md. Usually this is in a regulated or high-stakes organization (bank, insurer, health, large SaaS with an enterprise trust posture).
   - **Co-signer:** Second-line model risk, AI governance, or internal audit, who needs "why was this released."
   - **Budget line:** Wedge spend comes from platform engineering / DevOps tooling, which is the same line that pays Harness, LaunchDarkly, and Braintrust (e.g., Braintrust Pro $249/mo; LangSmith Plus $39/seat; enterprise deals are custom). Expansion spend comes from **AI governance / GRC**, the line paying ServiceNow AI Control Tower and IBM watsonx.governance.
2. **Evaluation-evidence verification ("claim-preserving evaluation evidence").** This is a neutral verifier and normalizer between eval producers (Braintrust, LangSmith, model consoles, Rubrist, Inspect) and decision consumers (release gates and governance platforms). It covers trust classes, scope binding, and no silent upgrades. The IETF draft (2026-09-23) shows the conceptual space is opening.
   - **Buyer:** AI governance / model-risk.
   - **Budget:** GRC tooling.
   - This is a thinner category and likely needs standards work to exist.

## B. The incumbent most likely to ship Dailies' differentiators as a feature, and how fast

**#1 Harness (most likely to ship first, as a feature).** Assessment: ASSUMPTION based on these facts.
- It already ships a native **blocking-vs-advisory eval gate** inside the pipeline: AI Evals beta (2026-07-21), with domain suites that block and master suites that are advisory.
- It already has **OPA policy on eval configs, RBAC, and audit trails on threshold changes**.
- Agent DLC claims "a single audit trail from development to production."
- It has ML-based Continuous Verification with baselines, plus approvals and canaries.
- Its OSS `harness-evals` already does baseline comparison and exit codes 0/1/2. Its docs are silent on evaluator-error vs failure and on inconclusive outcomes.
- Adding "evaluator error → inconclusive/pause" and "mandatory criterion missing → inconclusive" is incremental for a team that already owns pipeline semantics.
- **Estimated timing (ASSUMPTION): 1–3 quarters** to ship tri-state plus error semantics for AI Evals, likely when AI Evals leaves beta.
- **What Harness is unlikely to ship soon:** producer-neutral **trust classes** and **scope-bound claims**. Its incentive is to make Harness AI Evals the evidence producer, not to verify others' evidence.

**#2 Dynatrace + Arize (most likely to ship the full semantics).**
- Arize has **already published the spec** as guidance (2026-09-22): SHIP/HOLD/REVIEW; "missing or invalid evidence produces REVIEW … does not silently pass"; "distinguish a failing system from an evaluator that could not run"; and the record must show "which evidence authorized its deployment."
- Dynatrace already has a release-validation engine (SRG) with a distinct `error` status.
- The deal closed 2026-10-01, and the integration is "over time."
- **Estimated timing (ASSUMPTION): 2–4 quarters** for an "AI release validation" in SRG driven by Arize evals.

**Others to watch:**
- **Microsoft Foundry:** published an "Agent Release Decision Record" with Pass/Review/Block (2026-09-24). It is labeled "not a Microsoft product standard," but productizing it is plausible on a similar timeline.
- **Braintrust:** the eval-native leader, with CI action, enterprise audit logs, a Decisions API with confidence, and cross-vendor Patterns. It can add gate semantics quickly, but it is structurally a *producer* and grades its own evidence.
- **LaunchDarkly:** owns the runtime rollout (AgentControl plus guarded releases plus Release Autopilot). It is a likely integration target more than a semantic competitor.
- **Model vendors** (OpenAI with Promptfoo and Statsig, Anthropic's Console): they own the most-used eval surfaces, but they have a referee-player conflict.

## C. Best-in-category criteria, ranked

1. **Never fabricates a pass (fail-safe evidence semantics).** Errored, unexecuted, skipped, or missing evidence cannot promote, and it cannot silently vanish from an aggregate.
   - Evidence: Promptfoo's CI examples gate only on `failures`; Braintrust excludes skipped/null scores from aggregates; harness-evals `None` skip; lightspeed PR #216 None→0.0; OpenAI Evals rate-limit failures; IETF draft R-CP-3 and R-CP-6; Arize "does not silently pass."
2. **Honest paired comparison with uncertainty, and "inconclusive when underpowered."** Paired baseline/candidate per case, repeated trials, and a non-inferiority or interval rule instead of a raw threshold.
   - Evidence: judge drift from 0.83 to 0.78 on unchanged output; about ±5 points on 200 cases; identical evals up to 20 points apart (IBM); Anthropic "challenging to distinguish from normal variation"; statgate's existence; Arize "size … tolerance band using measured run-to-run variance."
3. **Scope-honest claims.** The decision says what it covers (regression set vs sealed representative vs production sample) and never generalizes.
   - Evidence: Anthropic's narrow eval set vs the broader ablation suite; VB Pulse 42–79% post-eval failures; "a green check certifies … every configured threshold cleared on a sampled dataset" (SoftwareSeni 2026-11-30, https://www.softwareseni.com/evals-became-the-new-ci-gate-and-what-a-green-check-certifies/).
4. **Neutral intake of the evidence teams already have.** It works over model consoles, LangSmith, Braintrust, Promptfoo, DeepEval, Inspect, and in-house scripts, without forcing migration.
   - Evidence: about 3 tools per team; 74% plan to add or replace platforms; consoles are the top primary platform; ownership churn (OpenAI–Promptfoo/Statsig, Dynatrace–Arize, Cisco–Galileo); neutrality worries (https://dev.to/nebulagg/top-5-ai-agent-eval-tools-after-promptfoos-exit-576i). Braintrust is already ingesting competitors' traces.
5. **Customer-owned, versioned, reviewable release policy.** Mandatory, blocking, and advisory criteria; severity tiers; overrides with reason and expiry; policy-as-code.
   - Evidence: 60% say they need "an agreed, written evaluation pass rate" first (VB Pulse November); Harness blocking/advisory plus OPA; Microsoft C0–C3; llm-release-governor override expiry; Kosli Rego.
6. **An auditor-readable decision record that lands in the system of record.** It must be reproducible from inputs, evidence, and policy, and exportable to ServiceNow, IBM, or Jira.
   - Evidence: 12 of 15 ServiceNow customers report an evidence gap; the Microsoft Agent Release Decision Record; Anthropic's "tooling to make prompt changes easier to review and audit"; EU Art. 12 and 43(4); FDA PCCP modification protocol; NAIC documented program.
7. **Evaluator reliability is visible.** Judge calibration is consumed as evidence; an uncalibrated judge cannot auto-promote.
   - Evidence: kappa 0.47 story; LaunchDarkly's guide lists calibration, resolution, repeatability, and stability; Microsoft "calibrated … before they control a release"; Arize "uncalibrated judge should prevent automatic shipping." (This maps to Rubrist's TARGET role.)
8. **Fits the enforcement points.** Native GitHub Actions, Argo Rollouts AnalysisTemplate, LaunchDarkly guarded-rollout metrics, Harness steps, Dynatrace SRG.
   - Evidence: the canary-analysis history, where the pipeline owner wins; LaunchDarkly makes judge scores rollout metrics; flaky gates get force-merged.
9. **Cheap and fast to adopt.** Deterministic-first, cost-bounded judge runs, minutes to first gate.
   - Evidence: 26% name eval cost as the top selection factor (VB Pulse October); the $4,200 weekend judge bill anecdote; Promptfoo and DeepEval "survive" because of fast deterministic exit codes.
10. **Treats forced model migrations as first-class release events.** Pinned identity, shadow or paired comparison, and a documented decision before the provider's deadline.
    - Evidence: InformationWeek 2026-11-30; Braintrust retirement warnings; Anthropic's 60-day notice.

## D. White space now, and what is NOT white space

**White space (as far as I could find, Dec 2026):**
- **A productized, vendor-neutral AI release decision record.** Arize (2026-09-22), Microsoft (2026-09-24), and an IETF draft (2026-09-23) each describe it, and all three are *guidance or requirements*. No large vendor ships it producer-neutrally. The consensus is forming in public, so the window is open but closing.
- **Trust classification of evaluation evidence by producer and verifiability** (verified / deterministic / self-reported), carried through aggregation. I found no vendor doing this.
- **Scope-bound claims**, distinguishing regression-corpus, sealed representative, production-sample, and manual-review evidence in the decision. I found no vendor doing this explicitly.
- **The bridge from eval platforms to governance systems of record.** This is the "evidence gap" ServiceNow customers report.
- **Forced-migration decisions**, such as provider deprecations and model swaps, as a packaged workflow.

**NOT white space. Dailies must not claim these as unique:**
- CI gating, thresholds, pass-rate gates, baseline comparison, repeated trials, experiment comparison. Promptfoo, DeepEval, Braintrust, Datadog, Harness, Foundry, and AgentCore all do these.
- A **tri-state outcome** per se: Kayenta 2018, Argo Inconclusive, Dynatrace SRG, statgate, llm-release-governor, Arize, Microsoft.
- **Error vs failure as a principle:** Inspect, Argo, Dynatrace, Arize guidance. Dailies can claim *enforcement of it in AI release decisions across producers*, not the idea.
- Mandatory/advisory/blocking criteria (Harness, Microsoft).
- Overrides with reasons (llm-release-governor, Kosli).
- Audit trails, RBAC, and policy-as-code (Harness OPA, Braintrust enterprise audit logs, Kosli, ServiceNow).
- Statistical non-inferiority gating (statgate).
- Compliance-framework mapping (Promptfoo, Openlayer, ServiceNow).
- "Release gate for AI" as a phrase. It now also means **release control for AI-*written* code**: LaunchDarkly Release Autopilot, Kosli's AI-assisted delivery, and HN's `release-gate` for agent PRs. Dailies must say "changes *to* AI systems."

## E. Three positioning options

### Option 1: "No false promotions." The fail-safe gate that never turns a judge outage, a skipped score, or a narrow test set into a green release.
- **Strongest evidence:** Mainstream tools let missing evidence disappear: Promptfoo's CI examples gate on `failures` only; Braintrust excludes skipped scores from aggregates; harness-evals skips `None`; lightspeed PR #216 None→0.0. The Anthropic postmortem shows green-on-narrow-scope. The IETF draft independently codifies the same rule.
- **Buyer:** Bottom-up AI platform engineers. It fits the CURRENT CLI and GitHub Action.
- **Biggest risk:** It is a *feature*. Harness, Braintrust, or Promptfoo can add "errors → inconclusive" in a sprint. "Inconclusive" may be read as friction and bypassed, which is Walker's force-merge dynamic. The micro-OSS shelf is crowded and gets little attention (statgate, llm-release-governor, AIGov Core). Monetization is weak on its own.

### Option 2: "AI change control for regulated release owners." The decision record your second line, auditor, and governance platform can read: what changed, on which evidence, of what trust, under whose policy, and why it was promoted, blocked, or left inconclusive.
- **Strongest evidence:** 12 of 15 ServiceNow AI Control Tower customers report a model-specific evidence gap, and technical evidence "has to return to Control Tower." Gartner created an AI Governance Platforms MQ (June 2026). Anthropic committed to "tooling to make prompt changes easier to review and audit." EU Art. 12 logging and Art. 43(4) predetermined changes apply from 2027-12-02 for Annex III. FDA PCCP is structurally the same artifact. Kosli shows a bank-led evidence startup path ($10M Series A co-led by Deutsche Bank). Forced model deprecations create recurring decision events.
- **Biggest risk:** The regulatory clock slipped. The EU high-risk dates are Dec 2027 and Aug 2028. SR 26-2 explicitly excludes GenAI. Colorado softened its law. Enterprise sales cycles are long for a pre-traction CLI (57 downloads per month). ServiceNow and IBM could build intake themselves, and Harness already sells "single audit trail" into regulated buyers. Most real evidence will be third-party. Under ADR-0001 and the proposed ADR-0006 it would be `self_reported` and inadmissible by default, so early regulated deployments may run mostly on overrides. That is honest, but it can look like the product says "no" to everything.

### Option 3: "The neutral referee." A release decision layer that is not owned by a model vendor or an eval/observability vendor. Bring any evidence; Dailies says what it proves, at what trust, under your policy.
- **Strongest evidence:** The referees are being bought by players: OpenAI owns Promptfoo and Statsig; Anthropic's console is the most-used eval surface (40% primary, 64% use); Cisco, Dynatrace, ClickHouse, and CoreWeave absorbed eval vendors. Teams use about 3 tools and 74% plan to add or replace one. Neutrality concerns are already voiced. Cross-tool comparability is poor: identical evals differ by up to 20 points and there are 31 result formats.
- **Biggest risk:** Neutrality is a weak purchase trigger by itself, because nobody buys "neutral"; they buy outcomes. Harness, Dynatrace, and LaunchDarkly are also neutral with respect to model vendors and own the enforcement point. Making the referee useful requires good intake adapters (ADR-0006 is still Proposed) and ideally producer-signed evidence (ADR-0006 option D), which needs producer cooperation Dailies does not have. Braintrust Patterns already ingests LangSmith, Datadog, Arize, and Langfuse sources.

**Analyst lean (ASSUMPTION; the strategy agent owns the final call):**
- Lead with **Option 1 as the developer-facing wedge**, because it is provable now with adversarial tests and matches CURRENT capability.
- Make **Option 2 the business and category** (AI change control), because that is where a budget owner exists and where incumbents' incentives diverge from neutrality.
- Use **Option 3 as the narrative glue**.
- Explicitly avoid claiming tri-state, thresholds, CI gating, or error-vs-failure as unique.

---

## Appendix: corrections to docs/positioning.md (dated 2026-08-22)

1. Add Harness AI Evals (2026-07-21), the Microsoft Foundry GitHub Action plus Pass/Review/Block guidance (2026-09-24), AWS AgentCore on-demand evals (GA 2026-03-31), Datadog LLM Experiments in CI, LaunchDarkly AgentControl guarded rollouts plus Release Autopilot (GA 2026-11-16), and Dynatrace SRG plus Arize (closed 2026-10-01) to "Category context."
2. Add to "must not claim unique": tri-state outcomes, the evaluator-error-vs-failure principle, mandatory/advisory criteria, and overrides.
3. Update ownership: Promptfoo is being acquired by OpenAI; Arize is now Dynatrace; Galileo is now Cisco; Langfuse is now ClickHouse; Humanloop is shut down.
4. Banking: SR 11-7 has been superseded by SR 26-2, and GenAI/agentic AI are out of its scope.
5. EU: Annex III high-risk applies 2027-12-02 and Annex I 2028-08-02 (Reg. (EU) 2026/1744).
6. Note the naming collision with "release control for AI-written code."
