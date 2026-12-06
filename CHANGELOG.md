# Changelog

Notable changes to Dailies are recorded here. The project follows semantic
versioning while the public API remains pre-1.0.

## Unreleased

## 0.5.0 — prepared 2026-12-06, not yet published

- Align the npm package, GitHub Action default, and plugin at 0.5.0 so the
  README matches what `npx dailies` installs. This pre-1.0 breaking release
  ships the unversioned public names and the two named formats (ADR-0010),
  Rubrist v2 evidence (ADR-0008), and abstention-as-not-passing (ADR-0009),
  plus the fixes below. Configurations and reports written for 0.4.0 can't
  be read by 0.5.0; recreate them with the `contract` identifiers below.
  Set the release date here when the package is published.

- **Gate on Promptfoo, DeepEval, or Braintrust results you already have**
  (ADR-0006 option B, accepted 2026-12-06). A single-format configuration
  with `candidate.type` and `judge.type` set to `imported` reads one pinned
  result file: `promptfoo-results` (promptfoo 0.127.0, `results.version`
  3), `deepeval-test-run` (deepeval 4.3.7), or `braintrust-experiment`
  (braintrust 4.0.0 experiment records). Every case maps one to one onto the
  declared corpus by an exact key, or the run stops before deciding. The
  outcome is the platform's own pass/fail or a Dailies threshold on a named
  score. The evidence is always `self_reported`, the candidate is recorded
  as producer-asserted, and a platform-reported error makes the run
  `inconclusive`. The report gains `judgeType: "imported"` and
  `importedEvidence`, and imported items carry no attempt ledgers.
  `dailies digest` also re-pins `judge.digest`. Field mappings
  (`docs/imported-results.md`) and the runnable examples in
  `fixtures/examples/imported/` were written from each platform's package
  sources, not captured runs. Not available in the suite format, and not
  gate-5 comparator work.
- **Signed decision records** (ADR-0013, accepted 2026-12-06). `dailies
  sign` writes a detached Ed25519 signature (`dailies/decision-signature/v1`)
  over the exact bytes of a single or suite `report.json`, and `dailies
  verify` checks it against the public keys you trust, failing closed with a
  named reason. Dailies signs only reports that pass inspection and removes
  `DAILIES_SIGNING_KEY` from candidate commands' environment. The GitHub
  Action takes an optional `signing-key` secret and exposes
  `signature-json`. Report contracts are unchanged.
- **A single-format decision now accounts for missing evidence and evaluator
  error** (ADR-0011, ADR-0012, accepted 2026-12-06). The decision rule
  `dailies/error-bounds/v1` (`docs/error-bounds-v1.md`) promotes only if the
  policy holds in the worst case consistent with the evidence, blocks only if
  it fails in the best case, and is otherwise `inconclusive` with a computed
  work order. With the defaults and complete evidence, decisions are
  unchanged.
  - An endpoint that is still unavailable after its last retry (a timeout,
    a transport failure, HTTP 429, or HTTP 5xx) leaves its item missing,
    counted both ways. Previously a judge outage was always `inconclusive`
    and a candidate outage always blocked. `availability.candidate:
    product_failure` restores the blocking attribution for candidates, and
    `availability.maxMissingFraction` caps the missing share.
  - `errorModel` declares how far verdicts are trusted: `none` (the default,
    stated in the report), `declared` false-pass and false-fail rates
    (recorded as `self_reported`), or `votes`, where Dailies calls an HTTP
    judge 3 or 5 times per item and takes the majority. An error model can
    make a decision `inconclusive` but never reverse it.
  - `report.json` gains `decisionBasis` (the rule, the precedence row, the
    resolved error model, the missing items, the bounds, and the work order)
    and per-item `votes`; `report.md` gains a "Decision basis" section.
    Report validation recomputes all of it. New exports: `decideWithinBounds`,
    `consistentTruePasses`, `majorityErrorRate`, `voteErrorUpperBound`,
    `explainDecision` (now taking the items), and the error-model and
    availability schemas.
  - The authored invariant gate has 27 scenarios (54 trials); its candidate
    transport and timeout scenarios now declare `product_failure`.
- Clear the dev-only advisories (vite, source-map-js, fast-uri, and the
  vitest mocker): vitest moves to 4.1.12 and the lockfile takes the patched
  transitive versions. `npm audit` reports 0 vulnerabilities. This
  supersedes Dependabot PRs #29 to #32.
- Smaller CLI fixes from the 2026-12-05 audit: `dailies --version` prints
  the installed version; an input digest mismatch says how to re-pin the
  corpus with `dailies digest`; an inadmissible-evidence message names the
  `trustPolicy` keys that admit it deliberately; a suite report whose
  provider failed shows the evidence error instead of a 0.0% pass rate, and
  the CLI prints the first evidence error. The npm package now ships the
  suite examples and `scripts/mock-rubrist.mjs`.
- Add the seeded decision-correctness gate (`npm run decision:correctness`,
  run in CI). It runs the real single-format engine over 27 seeded-truth
  scenarios, 540 runs, and fails on any false promotion, on nondeterminism,
  on a failed ADR-0011 or ADR-0012 acceptance check, or when the measured
  error rates drift from the pinned record that
  `docs/decision-correctness-v1.md` publishes. Today: 0 false promotions;
  0 false blocks with 3 or 5 judge votes; the remaining false blocks come
  from judge noise with no error model declared and from the opt-in
  `product_failure` attribution. Internal correctness evidence only; it
  supports no comparative claim.
- Document the command and HTTP candidate and the HTTP judge wire contracts
  in `docs/http-contracts.md`, with a minimal judge and the failure-to-decision
  mapping. They were previously defined only in the source.
- The single format takes an optional `retry.maxAttempts` (1 to 5; default
  2, unchanged) for candidate and judge calls. Only timeouts, transport
  failures, HTTP 429, and HTTP 5xx are retried, honoring `Retry-After` up to
  5 s. A rate-limited candidate endpoint no longer has to block a release
  that more attempts would have completed.
- A single-format run now says which rule decided it. The CLI prints a
  `reason:` line and `report.md` a "Decided by" line naming the ADR-0005
  precedence row or the failed thresholds, with the counts that triggered it
  (for example, "1 of 1000 candidate executions failed: a candidate execution
  failure blocks the release"). The explanation comes from the same function
  that makes the decision, and `report.json` records its basis.
  `explainDecision` and `explainReportDecision` are exported.
- Upgrade the runtime dependency `zod` from 3.25 to 4.6.7 to take the fix for
  GHSA-mrhx-c7xc-m3w5 (memory exhaustion while validating oversized
  constrained collections), which zod 3 does not receive. Validation failures
  now print one readable line per problem with its path instead of a raw JSON
  issue list, and numbers must be finite. A candidate-assessment report that
  omits its resolved `trustPolicy.admissibleClasses` is now refused, as the
  schema always intended; zod 3 had silently filled in the configuration
  default.
- The GitHub Action no longer lets a configuration or run error pass CI as a
  warning. The CLI exits 2 both for an inconclusive decision and for an error
  that writes no report; with `fail-on-inconclusive: false` the action now
  warns only when a fresh `report.json` records `inconclusive`, and fails the
  step when no report was written or the report disagrees with exit code 2.
- Give the public API unversioned names (ADR-0010). The suite takes the plain
  names, and the candidate assessment's say so:
  - suite: `parseSuiteConfig`, `suiteConfigSchema`, `SuiteConfig`,
    `SuiteConfigInput`, `suiteReportSchema`, `SuiteReport`,
    `buildSuiteReport`, `serializeSuiteReport`,
    `parseCanonicalSuiteReportBytes`, `renderSuiteMarkdown`,
    `buildSuiteDecisionStatement`, `preflightSuiteRelease`,
    `runSuiteRelease`;
  - release policy: `releasePolicySchema`, `ReleasePolicy`,
    `applyReleasePolicy`, `verifyReleasePolicy`, `releasePolicyDigest`,
    `releasePolicyCandidateProjection`, `criterionPolicySchema`,
    `CriterionPolicy`, `CriterionPolicyResult`, `PolicyDecision`,
    `binaryCalibrationRequirementSchema`, `BinaryCalibrationRequirement`;
  - candidate assessment (the former 5 and policy 1):
    `parseCandidateAssessmentConfig`, `CandidateAssessmentConfig`,
    `candidateAssessmentReportSchema`, `CandidateAssessmentReport`,
    `runCandidateAssessment`, `candidatePolicySchema`, `CandidatePolicy`,
    `applyCandidatePolicy`, and the rest of the `Candidate*` names;
  - single: `parseSingleConfig`, `singleConfigSchema`, `SingleConfig`,
    `singleReportSchema`, `SingleReport`;
  - robustness: `classifySingleInvariantReport`,
    `classifyCandidateInvariantDecision`, `classifySuiteInvariantDecision`.

  Source modules follow: `suite-config`, `suite-report`, `suite-runner`,
  `release-policy`, and `candidate-assessment-config`, `-report`, `-runner`
  and `candidate-policy`.
- Keep two formats with named identifiers (ADR-0010, founder decision
  2026-09-27). Each configuration and report declares a `contract` beside
  `schemaVersion: 1`, and the CLI, the digest command, and
  `parseReportForInspection` dispatch on it:
  - the **single** format is the former configuration and report 4:
    `dailies/single-config/v1` and `dailies/single-report/v1`;
  - the **suite** format is the former calibration-aware configuration and
    report 6: `dailies/suite-config/v1` and `dailies/suite-report/v1`. It may
    leave out `calibrationEvidence`, which binds a null source for every
    criterion;
  - release policy 2 is the only policy, `dailies/release-policy/v1`.

  Configuration and report 5 and release policy 1 are removed as formats;
  their runner, aggregation, and decision statement remain as the suite's
  embedded candidate assessment, which has no identifier of its own. The
  authored-invariant seams become `single_*`, `candidate_policy`, and
  `suite_policy`, and the scenario IDs drop their v5/v6 names. The suite
  report's decision statement reads "under release policy", its markdown
  heading is "Suite release report", and a configuration naming neither
  contract is refused with both named. The report references are now `docs/single-format.md` and
  `docs/suite-format.md`, and the examples are `fixtures/examples/suite/` and
  `fixtures/examples/suite-calibrated/`. Configurations and reports written
  before this change can't be read.
- Take Rubrist's launch-baseline contract names (Rubrist Batch 8G, Dailies
  ADR-0010): the vendored contracts are `rubrist/assessment-receipt/v1`,
  `rubrist/binary-calibration/v1`, and `rubrist/evaluator-suite-manifest/v1`
  with schema version 1 and the `rubrist/evaluator-identity/v1` basis, and
  the evidence kinds are `rubrist_receipt_v1` and
  `rubrist_binary_calibration_v1`. Their modules and exports drop the `v2`
  suffix (for example `src/rubrist-receipt.ts` and `verifyRubristReceipt`).
- Switch every report format to Rubrist v2 evidence in place (ADR-0008
  decision 2, with Rubrist Batch 8D). Reports v4 to v6 verify assessment
  receipt v2, v5 and v6 pin evaluator suite manifest v2, and v6 verifies
  binary calibration v2. The evidence kinds are now `rubrist_receipt_v2` and
  `rubrist_binary_calibration_v2`. The v1 verifiers, vendored v1 contracts, and
  v1 fixtures are deleted; configuration versions are unchanged, and pinned
  manifest and calibration digests must name v2 artifacts.
- Count a Rubrist evaluator's abstention as not passing (ADR-0009, founder
  decision 2026-09-26). An item outcome can be `abstain`; the pass rate stays
  `passed / total`, reports (v4 to v6 markdown included) show `abstained`
  separately, and an abstention compares with its baseline as a fail does.
- The mock Rubrist server serves receipt v2 and takes `--abstain-criterion`,
  and the bundled examples use the v2 manifest and calibration fixtures.
- Vendor Rubrist's assessment receipt v2, evaluator suite manifest v2, and
  binary calibration v2 contracts byte-identically, with their conformance
  corpora, and verify them independently (ADR-0008 decision 1, Rubrist Batch
  8A). v2 evidence names the evaluator by a definition digest and the exact
  execution binding.
- Remove read-only inspection of historical v3 reports and the captured v3
  fixtures (ADR-0008, founder decision 2026-09-25). Nothing reads a v3 report
  any more; report v4 keeps the same integrity and Rubrist-linkage rules it
  previously borrowed from the v3 schema.

## 0.4.0 — 2026-09-23

- Publish the Rubrist-compatible consumer and align the npm package, GitHub
  Action default, and plugin at 0.4.0. This pre-1.0 breaking release consumes
  Rubrist 0.3.0 evidence; Dailies 0.3.x remains the Coeval-era consumer.
  Existing Coeval configuration identifiers are not aliases. Recreate
  disposable test evidence using the renamed contracts before using 0.4.0.

- Rename the consumed evidence provider Coeval to Rubrist (ADR-0007, owner
  decision 2026-09-22). Vendored contract IDs are now `rubrist/<name>/v1` and
  `rubrist-canonical-json/v1`; the configuration judge/provider `type` is
  `rubrist`; report evidence kinds are `rubrist_receipt_v1` and
  `rubrist_binary_calibration_v1`; exported names follow (for example
  `verifyRubristReceipt`); `src/coeval.ts` and `scripts/mock-coeval.mjs` are
  now `src/rubrist.ts` and `scripts/mock-rubrist.mjs`. The old spellings are
  not accepted as aliases. Vendored contracts are re-vendored byte-identical
  from Rubrist, and derived digests and examples are regenerated. The
  `dailies` plugin is aligned with the 0.4.0 package release.
- Propose ADR-0006 for Promptfoo, DeepEval, and Braintrust result intake.
  It records that imported results are `self_reported` under ADR-0001 and
  lists the questions that need a decision first: candidate-execution
  ownership, scope identity, and score mapping. It adds a "Bring your own eval
  platform" README section and a PLAN note. Docs only; no runtime change.
- Make the Coeval `bounds polling` test deterministic: it drives the poll
  deadline through a faked `Date` instead of a 25ms wall-clock budget, so a
  slow local round-trip can no longer turn the expected `deadline`
  termination into a recorded `timeout` attempt. Test-only; no runtime change.
- Bump the dev-only transitive dependency `fast-uri` (pulled in by `ajv`,
  used only in contract tests) from 3.1.5 to 3.1.8 in the lockfile to clear
  four high-severity advisories (GHSA-5jgf-p345-68v8, GHSA-f65p-4m7j-42xc,
  GHSA-fph4-wmhf-6fwf, GHSA-jqff-g426-hqxp). No runtime dependency changes.
- Add `dailies digest --config <path>` to recompute the JSONL input
  artifact's SHA-256 digest and line count and rewrite only `inputs.digest`
  and `scope.expectedItems` in place for schema v4, v5, and v6 configs,
  preserving key order and formatting; `--check` reports drift without
  writing and exits `1` on mismatch. Document it in the README quickstart, a
  new CLI reference, and the `release-gate` skill.
- Add a composite GitHub Action at the repository root
  (`uses: luka-zivkovic/dailies@<ref>`) with `config`, `version`,
  `fail-on-inconclusive`, and `summary` inputs and `decision`, `exit-code`,
  `report-json`, and `report-md` outputs. It runs the pinned npm release,
  appends `report.md` to the job summary, fails on `block`, and fails on
  `inconclusive` by default (a `::warning::` only when explicitly opted out).
  The step logic lives in `scripts/action-run.sh` and is tested against a
  fake CLI for every exit-code mapping, stale-report handling, and outputs.
- Add runnable schema-v5 and schema-v6 examples under `fixtures/examples/`,
  generated from the vendored Coeval contract fixtures by
  `scripts/build-examples.mjs` (`npm run examples:build`), together with
  `scripts/mock-coeval.mjs`, a local stub for the three receipt-v1 endpoints
  that returns scripted, structurally valid evidence. End-to-end tests run
  the v4, v5, and v6 examples, check the committed files against the
  generator, and show `block` and `inconclusive` paths through the stub.
- Add a Claude Code plugin marketplace (`.claude-plugin/marketplace.json`)
  and the `dailies` plugin with a `release-gate` skill so a coding agent can
  install Dailies in one line, initialize a digest-pinned starter corpus, run
  the release evaluation, and read the tri-state decision without treating
  `inconclusive` as a pass; document the install in the README.
- Add `CONTRIBUTING.md` describing the required local checks, the
  `TARGET`/`CURRENT`/`ASSUMPTION` evidence labels, and the rule against
  implementing proposed ADRs without approval; link it from the README.
- Run continuous integration on a Node.js 20 and 22 matrix and add the
  `npm run invariant:batch6` robustness gate as a CI step.
- Stop hardcoding the test count in the README and describe the CI matrix
  and invariant gate accurately.

## 0.3.0 — 2026-08-26

- Add `dailies init [directory]` to generate a runnable, digest-pinned starter
  corpus and schema-v4 configuration without overwriting existing files.
- Make the npm quickstart lead directly from installation to a first auditable
  release report.

## 0.2.1 — 2026-08-26

- Correct the public npm installation instructions after the `0.2.0` registry
  release.

## 0.2.0 — 2026-08-26

- Bind release decisions to exact evidence scopes and explicit trust classes.
- Emit `promote`, `block`, or `inconclusive` without turning missing evidence
  into a synthetic product result.
- Add additive v5 multi-criterion suite policy and v6 calibration-aware policy.
- Verify pinned Coeval receipts, evaluator-suite manifests, and binary
  calibration artifacts through closed contracts and adversarial fixtures.
- Add deterministic retry evidence, canonical reports, and an authored
  invariant robustness gate.
- Publish the library entry point and TypeScript declarations alongside the
  CLI.

## 0.1.0 — 2026-08-11

- Initial local CLI for evaluating a candidate against historical JSONL inputs.
- Command and HTTP candidates, exact-match and HTTP judges, JSON/Markdown
  reports, and tri-state CI exit codes.
