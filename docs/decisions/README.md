# Dailies architecture decisions

ADRs record product and architecture choices that refine `PRODUCT.md`.

Status meanings:

- **Accepted:** authoritative until superseded by another accepted ADR.
- **Proposed:** recommended direction awaiting founder review; do not build new
  runtime behavior that depends on it.
- **Superseded:** retained for history, with a link to its replacement.

## Index

- [0001 — Evidence trust classes](0001-evidence-trust-classes.md) — Accepted
- [0002 — Release-evidence execution ownership](0002-release-evidence-execution-ownership.md) — Accepted
- [0003 — Scope-bound release decisions](0003-scope-bound-release-decisions.md) — Accepted
- [0004 — Multi-criterion release policy](0004-multi-criterion-release-policy.md) — Accepted
- [0005 — Release-decision precedence under mixed evidence](0005-decision-precedence.md) — Accepted
- [0006 — Third-party eval-platform result intake](0006-third-party-eval-result-intake.md) — Accepted (option B); implemented in the single format
- [0007 — Rename consumed Coeval identifiers to Rubrist](0007-rubrist-rename-consumed-identifiers.md) — Accepted; ADR-0008 changes the consumed Rubrist evidence kinds before launch
- [0008 — Consume Rubrist v2 evidence and restart at a v1 launch baseline](0008-rubrist-v2-evidence-and-launch-baseline.md) — Accepted; its format decision is recorded in ADR-0010
- [0009 — An abstained Rubrist outcome counts as not passing](0009-abstained-rubrist-outcomes.md) — Accepted
- [0010 — Two formats with named identifiers at the launch baseline](0010-two-formats-at-launch.md) — Accepted
- [0011 — Evidence sufficiency accounts for evaluator error](0011-statistical-decision-sufficiency.md) — Accepted; implemented in the single format
- [0012 — Availability failures are bounded missing evidence, not integrity failures](0012-availability-versus-integrity-failures.md) — Accepted; implemented in the single format
- [0013 — Signed decision records](0013-signed-decision-records.md) — Accepted; implemented for single and suite reports
