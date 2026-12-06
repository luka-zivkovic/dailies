/**
 * `dailies/decision-signature/v1`: a detached Ed25519 signature over the exact
 * bytes of a single or suite report (ADR-0013).
 *
 * Report validation proves that a report is internally consistent. It cannot
 * prove who wrote it: anyone can produce a consistent report with an HTTP
 * judge they control. A signature binds the exact report bytes to the holder
 * of a private key, so a consumer that trusts the matching public key can
 * tell a decision record its producer signed from one written by anyone else.
 * It does not make the evidence more trustworthy: a signed self-reported
 * report is still self-reported.
 */
import { createHash, createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import { SINGLE_REPORT_CONTRACT, SUITE_REPORT_CONTRACT } from './contracts.js';
import { parseReportForInspection } from './report.js';

export const DECISION_SIGNATURE_CONTRACT = 'dailies/decision-signature/v1' as const;

/**
 * Environment variable that may hold the PEM signing key for `dailies sign`.
 * Dailies removes it from the environment of candidate commands.
 */
export const SIGNING_KEY_ENV = 'DAILIES_SIGNING_KEY';

const sha256Digest = z.string().regex(/^sha256:[0-9a-f]{64}$/, 'expected sha256:<64 lowercase hex>');

export const decisionSignatureSchema = z.object({
  contract: z.literal(DECISION_SIGNATURE_CONTRACT),
  schemaVersion: z.literal(1),
  algorithm: z.literal('ed25519'),
  /** `sha256:` of the signer's public key in SPKI DER form. */
  keyId: sha256Digest,
  subject: z.object({
    contract: z.enum([SINGLE_REPORT_CONTRACT, SUITE_REPORT_CONTRACT]),
    /** `sha256:` of the exact report bytes. */
    digest: sha256Digest,
    byteLength: z.number().int().nonnegative(),
    decision: z.enum(['promote', 'block', 'inconclusive']),
    decisionStatement: z.string().min(1),
  }).strict(),
  /** Base64 Ed25519 signature over `signingInput`. */
  signature: z.string().regex(/^[A-Za-z0-9+/]{86}==$/, 'expected a base64 Ed25519 signature'),
}).strict();

export type DecisionSignature = z.infer<typeof decisionSignatureSchema>;

export type SignatureFailure =
  | 'invalid_signature_record'
  | 'report_bytes_mismatch'
  | 'invalid_report'
  | 'subject_mismatch'
  | 'untrusted_key'
  | 'bad_signature';

export type SignatureVerification =
  | {
      verified: true;
      keyId: string;
      contract: DecisionSignature['subject']['contract'];
      decision: DecisionSignature['subject']['decision'];
      decisionStatement: string;
    }
  | { verified: false; reason: SignatureFailure; message: string };

function sha256(bytes: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

/** The key id Dailies records for a public key: `sha256:` of its SPKI DER bytes. */
export function signingKeyId(key: KeyObject): string {
  const publicKey = key.type === 'private' ? createPublicKey(key) : key;
  return sha256(publicKey.export({ type: 'spki', format: 'der' }));
}

/**
 * The exact bytes that are signed: the UTF-8 JSON encoding of a fixed-order
 * array of every field except the signature.
 */
export function signingInput(record: Omit<DecisionSignature, 'signature'>): Buffer {
  const { subject } = record;
  return Buffer.from(JSON.stringify([
    record.contract,
    record.schemaVersion,
    record.algorithm,
    record.keyId,
    subject.contract,
    subject.digest,
    subject.byteLength,
    subject.decision,
    subject.decisionStatement,
  ]), 'utf8');
}

function requireEd25519(key: KeyObject, role: string): KeyObject {
  if (key.asymmetricKeyType !== 'ed25519') {
    throw new Error(`${role} must be an Ed25519 key, got ${key.asymmetricKeyType ?? 'a symmetric key'}`);
  }
  return key;
}

/** Load an Ed25519 private key from PEM text. */
export function loadSigningKey(pem: string): KeyObject {
  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch (error) {
    throw new Error(`could not read the signing key as a PEM private key: ${error instanceof Error ? error.message : String(error)}`);
  }
  return requireEd25519(key, 'the signing key');
}

/** Load an Ed25519 public key from PEM text. */
export function loadVerificationKey(pem: string): KeyObject {
  let key: KeyObject;
  try {
    key = createPublicKey(pem);
  } catch (error) {
    throw new Error(`could not read the public key as PEM: ${error instanceof Error ? error.message : String(error)}`);
  }
  return requireEd25519(key, 'the public key');
}

function parseReportBytes(reportBytes: Uint8Array) {
  const raw: unknown = JSON.parse(Buffer.from(reportBytes).toString('utf8'));
  return parseReportForInspection(raw);
}

/**
 * Sign the exact bytes of a report. The report must parse as a valid single
 * or suite report: Dailies does not sign a decision record it would reject.
 */
export function signDecisionRecord(reportBytes: Uint8Array, privateKey: KeyObject): DecisionSignature {
  requireEd25519(privateKey, 'the signing key');
  if (privateKey.type !== 'private') throw new Error('the signing key must be a private key');
  let inspection: ReturnType<typeof parseReportForInspection>;
  try {
    inspection = parseReportBytes(reportBytes);
  } catch (error) {
    throw new Error(`refusing to sign an invalid report: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const unsigned: Omit<DecisionSignature, 'signature'> = {
    contract: DECISION_SIGNATURE_CONTRACT,
    schemaVersion: 1,
    algorithm: 'ed25519',
    keyId: signingKeyId(privateKey),
    subject: {
      contract: inspection.contract,
      digest: sha256(reportBytes),
      byteLength: reportBytes.byteLength,
      decision: inspection.report.decision,
      decisionStatement: inspection.report.decisionStatement,
    },
  };
  return { ...unsigned, signature: sign(null, signingInput(unsigned), privateKey).toString('base64') };
}

/**
 * Verify a detached signature against the exact report bytes and the public
 * keys the consumer trusts. The key a signature names is never trusted on its
 * own say-so: it must be one of `trustedKeys`.
 */
export function verifyDecisionRecord(
  reportBytes: Uint8Array,
  signatureRecord: unknown,
  trustedKeys: KeyObject[],
): SignatureVerification {
  const fail = (reason: SignatureFailure, message: string): SignatureVerification => ({ verified: false, reason, message });
  const parsed = decisionSignatureSchema.safeParse(signatureRecord);
  if (!parsed.success) {
    return fail('invalid_signature_record', `not a ${DECISION_SIGNATURE_CONTRACT} record: ${z.prettifyError(parsed.error)}`);
  }
  const record = parsed.data;
  const digest = sha256(reportBytes);
  if (digest !== record.subject.digest || reportBytes.byteLength !== record.subject.byteLength) {
    return fail('report_bytes_mismatch',
      `the report bytes (${digest}, ${reportBytes.byteLength} bytes) are not the signed bytes ` +
      `(${record.subject.digest}, ${record.subject.byteLength} bytes)`);
  }
  let inspection: ReturnType<typeof parseReportForInspection>;
  try {
    inspection = parseReportBytes(reportBytes);
  } catch (error) {
    return fail('invalid_report', `the signed report is not a valid report: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (
    inspection.contract !== record.subject.contract ||
    inspection.report.decision !== record.subject.decision ||
    inspection.report.decisionStatement !== record.subject.decisionStatement
  ) {
    return fail('subject_mismatch', 'the signature record does not describe the report it signs');
  }
  const key = trustedKeys.find((candidate) => signingKeyId(candidate) === record.keyId);
  if (key === undefined) {
    return fail('untrusted_key', `the report was signed by ${record.keyId}, which is not a trusted public key`);
  }
  const { signature, ...unsigned } = record;
  if (!verify(null, signingInput(unsigned), key, Buffer.from(signature, 'base64'))) {
    return fail('bad_signature', `the signature does not verify under ${record.keyId}`);
  }
  return {
    verified: true,
    keyId: record.keyId,
    contract: record.subject.contract,
    decision: record.subject.decision,
    decisionStatement: record.subject.decisionStatement,
  };
}
