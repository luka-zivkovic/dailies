# ADR-0013: Signed decision records

Status: **Accepted**

Date: 2026-12-06

Decision owner: Luka Živković (founder).

## Context

`PRODUCT.md` promises an auditable `promote`, `block`, or `inconclusive`
decision. CURRENT report validation proves that a report is internally
consistent: `parseReportForInspection` recomputes the trust class, the
coverage, the decision, its basis, and the decision statement from the
report's own items and configuration. It cannot prove who wrote the report.

The gap is easy to use. Anyone can run Dailies against an HTTP judge they
control, admit its `self_reported` evidence with the override, and get a
report that passes inspection; or they can edit a report consistently by
hand. `docs/single-format.md` already said so and required that "a later
signing contract must be versioned explicitly".

The 2026-12-05 audit (`docs/analysis/2026-12-05/audit.md`, section C) found
the same gap one level down: a Rubrist receipt earns `verified` by being
internally consistent and bound to the submitted content, so a mock earns
the top trust class. ADR-0001 defers a signed receipt protocol. This ADR
does not change that; it covers the decision record Dailies writes, not the
evidence inside it.

A release decision of record is only useful to an auditor, an approver, or a
deployment system if they can tell the decision their release pipeline made
from one written by anyone else.

## Decision

The founder accepted signed decision records on 2026-12-06, answering a list
of open items that included this one. In the founder's words: "For things
left run, lets do them" ("run" reads as "open" in that message). The design
below is the one recommended with that list; its choices are recorded so they
can be revisited.

### 1. A detached signature contract

`dailies/decision-signature/v1` is a JSON record, written next to the report
as `report.signature.json`:

| Field | Meaning |
| --- | --- |
| `contract`, `schemaVersion` | `dailies/decision-signature/v1`, `1` |
| `algorithm` | `ed25519` |
| `keyId` | `sha256:` of the signer's public key in SPKI DER form |
| `subject.contract` | `dailies/single-report/v1` or `dailies/suite-report/v1` |
| `subject.digest`, `subject.byteLength` | `sha256:` and length of the exact report bytes |
| `subject.decision`, `subject.decisionStatement` | copied from the report |
| `signature` | base64 Ed25519 signature over the signing input |

The signing input is the UTF-8 JSON encoding of a fixed-order array of every
field except the signature:

```text
[contract, schemaVersion, algorithm, keyId, subject.contract, subject.digest,
 subject.byteLength, subject.decision, subject.decisionStatement]
```

The signature is detached, so neither report contract changes and the
report's bytes are exactly what was signed. `report.md` is a rendering of
`report.json` and is not signed.

### 2. Trust comes from the consumer's keys

A verifier passes the public keys it trusts. The `keyId` in a record only
names a key; a record is never trusted because of the key it names.
Verification checks, in order, and fails closed with a named reason:

1. the record matches the contract (`invalid_signature_record`);
2. the report bytes are the signed bytes (`report_bytes_mismatch`);
3. the report is a valid single or suite report (`invalid_report`);
4. the record's subject describes that report (`subject_mismatch`);
5. the signing key is one of the trusted keys (`untrusted_key`); and
6. the signature verifies under it (`bad_signature`).

Several trusted keys may be passed, which allows key rotation.

### 3. Dailies signs only what it would accept

`dailies sign` refuses a report that does not pass inspection. A signature
therefore always covers a report that is consistent today.

### 4. The candidate never holds the key

`dailies sign` reads the key from `--key <path>` or the `DAILIES_SIGNING_KEY`
environment variable. Dailies removes `DAILIES_SIGNING_KEY` from the
environment of candidate commands, so the system under test cannot sign its
own release decision. The GitHub Action takes the key as an optional
`signing-key` input from a secret, unsets it before the release run, passes
it only to the sign step, and fails the step if signing was requested and
failed.

### 5. What a signature means

A valid signature means that the holder of the private key attested to these
exact report bytes. It does not change the evidence's trust class (ADR-0001):
a signed `self_reported` report is still self-reported, and a decision made
on admitted self-reported evidence keeps its visible override. It does not
prove that the run happened as recorded if the key's holder lies or the key
is stolen; protecting the key is the producer's job. And it does not
authenticate the evidence inside the report: a `verified` Rubrist receipt is
still verified by consistency until a signed receipt protocol exists
(ADR-0001).

## Alternatives considered

- **An embedded signature field.** It changes the bytes being signed and
  needs a canonical form of the report. Detached records avoid both.
- **A shared-secret HMAC.** Every verifier could also forge.
- **JWS, COSE, in-toto attestations, or Sigstore keyless signing.** Each
  adds a dependency or, for keyless signing, a network identity provider at
  signing time. Ed25519 is in the Node.js standard library. An in-toto or
  Sigstore bundle that wraps this record is TARGET work if design partners
  ask for it.

## Consequences

- A consumer can tell a decision record its pipeline signed from a forged
  one with `dailies verify --report report.json --public-key key.pub.pem`.
- The contract is versioned: any change to the fields, the signing input,
  or the algorithm is `dailies/decision-signature/v2`.
- Signing is optional. An unsigned report keeps its current meaning:
  consistent, not authenticated.
- Key management (generation, storage, rotation, revocation) stays with the
  customer.
