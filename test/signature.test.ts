import { execFile } from 'node:child_process';
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSingleConfig } from '../src/config.js';
import { buildDecisionStatement, type SingleReport } from '../src/report.js';
import { runShadow } from '../src/runner.js';
import {
  DECISION_SIGNATURE_CONTRACT,
  loadSigningKey,
  loadVerificationKey,
  signDecisionRecord,
  signingInput,
  signingKeyId,
  verifyDecisionRecord,
} from '../src/signature.js';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cliPath = join(projectRoot, 'dist', 'cli.js');
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function keyPair(): { privateKey: KeyObject; publicKey: KeyObject } {
  return generateKeyPairSync('ed25519');
}

async function singleReport(): Promise<{ dir: string; report: SingleReport; bytes: Buffer }> {
  const dir = await mkdtemp(join(tmpdir(), 'dailies-signature-'));
  tempDirs.push(dir);
  const inputs = join(dir, 'inputs.jsonl');
  const inputBytes = JSON.stringify({ id: 'a', input: 'alpha', baseline_label: 'pass', baseline_output: 'alpha' }) + '\n';
  await writeFile(inputs, inputBytes);
  const config = parseSingleConfig({
    contract: 'dailies/single-config/v1',
    schemaVersion: 1,
    inputs: { type: 'jsonl', path: inputs, digest: `sha256:${createHash('sha256').update(inputBytes).digest('hex')}` },
    scope: {
      id: 'signed-regression',
      kind: 'regression_corpus',
      expectedItems: 1,
      collectionProcedure: 'Authored.',
      population: 'Synthetic.',
      timeWindow: { kind: 'not_applicable', reason: 'Synthetic.' },
    },
    candidate: { type: 'command', template: 'printf %s {input}' },
    judge: { type: 'exact-match' },
    thresholds: { minPassRate: 1, maxRegressions: 0 },
    output: { dir: join(dir, 'out') },
  });
  const report = await runShadow(config);
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n', 'utf8');
  return { dir, report, bytes };
}

describe('decision signatures (ADR-0013)', () => {
  it('signs the exact report bytes and verifies under the trusted key', async () => {
    const { bytes, report } = await singleReport();
    const { privateKey, publicKey } = keyPair();
    const record = signDecisionRecord(bytes, privateKey);
    expect(record).toMatchObject({
      contract: DECISION_SIGNATURE_CONTRACT,
      schemaVersion: 1,
      algorithm: 'ed25519',
      keyId: signingKeyId(publicKey),
      subject: {
        contract: 'dailies/single-report/v1',
        digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
        byteLength: bytes.byteLength,
        decision: 'promote',
        decisionStatement: report.decisionStatement,
      },
    });
    expect(signingKeyId(privateKey)).toBe(signingKeyId(publicKey));
    expect(verifyDecisionRecord(bytes, JSON.parse(JSON.stringify(record)), [publicKey])).toEqual({
      verified: true,
      keyId: record.keyId,
      contract: 'dailies/single-report/v1',
      decision: 'promote',
      decisionStatement: report.decisionStatement,
    });
  });

  it('signs a fixed-order encoding of every field but the signature', () => {
    const unsigned = {
      contract: DECISION_SIGNATURE_CONTRACT,
      schemaVersion: 1 as const,
      algorithm: 'ed25519' as const,
      keyId: `sha256:${'a'.repeat(64)}`,
      subject: {
        contract: 'dailies/single-report/v1' as const,
        digest: `sha256:${'b'.repeat(64)}`,
        byteLength: 12,
        decision: 'block' as const,
        decisionStatement: 'Decision block.',
      },
    };
    expect(signingInput(unsigned).toString('utf8')).toBe(
      `["dailies/decision-signature/v1",1,"ed25519","sha256:${'a'.repeat(64)}","dailies/single-report/v1",` +
      `"sha256:${'b'.repeat(64)}",12,"block","Decision block."]`,
    );
  });

  it('rejects a consistent forged report that the trusted key did not sign', async () => {
    const { bytes, report } = await singleReport();
    const trusted = keyPair();
    const forger = keyPair();
    // Dailies never signs a report it would reject.
    const inconsistent = structuredClone(report);
    inconsistent.items[0]!.candidate_output = 'beta';
    const inconsistentBytes = Buffer.from(JSON.stringify(inconsistent, null, 2) + '\n', 'utf8');
    expect(() => signDecisionRecord(inconsistentBytes, forger.privateKey)).toThrow(/refusing to sign an invalid report/);

    // A forger can produce a fully consistent report (here, a real run) and
    // sign it with their own key; only the trusted key's signature verifies.
    const signedByForger = signDecisionRecord(bytes, forger.privateKey);
    expect(verifyDecisionRecord(bytes, signedByForger, [trusted.publicKey])).toMatchObject({
      verified: false,
      reason: 'untrusted_key',
    });
    // Claiming the trusted key's id does not help: the signature fails under it.
    expect(verifyDecisionRecord(bytes, { ...signedByForger, keyId: signingKeyId(trusted.publicKey) }, [trusted.publicKey]))
      .toMatchObject({ verified: false, reason: 'bad_signature' });
  });

  it('rejects edited report bytes, edited signature fields, and a malformed record', async () => {
    const { bytes, report } = await singleReport();
    const { privateKey, publicKey } = keyPair();
    const record = signDecisionRecord(bytes, privateKey);

    const reformatted = Buffer.from(JSON.stringify(report) + '\n', 'utf8');
    expect(verifyDecisionRecord(reformatted, record, [publicKey])).toMatchObject({
      verified: false,
      reason: 'report_bytes_mismatch',
    });
    const blocked = structuredClone(report);
    blocked.decision = 'block';
    blocked.decisionStatement = buildDecisionStatement('block', blocked.scope.kind, blocked.scope.id, blocked.scope.inputArtifact.digest);
    const blockedBytes = Buffer.from(JSON.stringify(blocked, null, 2) + '\n', 'utf8');
    expect(verifyDecisionRecord(blockedBytes, record, [publicKey])).toMatchObject({ reason: 'report_bytes_mismatch' });

    expect(verifyDecisionRecord(bytes, { ...record, subject: { ...record.subject, decision: 'block' } }, [publicKey]))
      .toMatchObject({ verified: false, reason: 'subject_mismatch' });
    expect(verifyDecisionRecord(bytes, { ...record, signature: Buffer.alloc(64).toString('base64') }, [publicKey]))
      .toMatchObject({ verified: false, reason: 'bad_signature' });
    expect(verifyDecisionRecord(bytes, { ...record, extra: true }, [publicKey]))
      .toMatchObject({ verified: false, reason: 'invalid_signature_record' });
    expect(verifyDecisionRecord(bytes, { ...record, algorithm: 'rsa' }, [publicKey]))
      .toMatchObject({ verified: false, reason: 'invalid_signature_record' });
  });

  it('rejects an invalid report whose bytes were signed by someone else', async () => {
    const { privateKey, publicKey } = keyPair();
    const bytes = Buffer.from('{"contract":"dailies/single-report/v1","decision":"promote"}', 'utf8');
    const record = {
      contract: DECISION_SIGNATURE_CONTRACT,
      schemaVersion: 1,
      algorithm: 'ed25519',
      keyId: signingKeyId(publicKey),
      subject: {
        contract: 'dailies/single-report/v1',
        digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
        byteLength: bytes.byteLength,
        decision: 'promote',
        decisionStatement: 'Decision promote.',
      },
    } as const;
    const { sign } = await import('node:crypto');
    const signed = { ...record, signature: sign(null, signingInput(record), privateKey).toString('base64') };
    expect(verifyDecisionRecord(bytes, signed, [publicKey])).toMatchObject({ verified: false, reason: 'invalid_report' });
  });

  it('accepts only Ed25519 keys', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    expect(() => loadSigningKey(rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string))
      .toThrow(/must be an Ed25519 key, got rsa/);
    expect(() => loadVerificationKey(rsa.publicKey.export({ type: 'spki', format: 'pem' }) as string))
      .toThrow(/must be an Ed25519 key, got rsa/);
    expect(() => loadSigningKey('not a key')).toThrow(/could not read the signing key/);
  });
});

function runCli(args: string[], cwd: string, env: Record<string, string> = {}) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    execFile(process.execPath, [cliPath, ...args], { cwd, timeout: 10_000, env: { ...process.env, ...env } }, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') {
        reject(error);
        return;
      }
      resolve({ code: error && typeof error.code === 'number' ? error.code : 0, stdout, stderr });
    });
  });
}

describe('dailies sign and dailies verify', () => {
  it('signs with a key file or the environment and verifies, failing closed on tampering', async () => {
    const { dir, bytes, report } = await singleReport();
    const reportPath = join(dir, 'report.json');
    await writeFile(reportPath, bytes);
    const { privateKey, publicKey } = keyPair();
    const other = keyPair();
    await writeFile(join(dir, 'signing.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }));
    await writeFile(join(dir, 'trusted.pub.pem'), publicKey.export({ type: 'spki', format: 'pem' }));
    await writeFile(join(dir, 'other.pub.pem'), other.publicKey.export({ type: 'spki', format: 'pem' }));

    const signed = await runCli(['sign', '--report', 'report.json', '--key', 'signing.pem'], dir);
    expect(signed.code, signed.stderr).toBe(0);
    expect(signed.stdout).toContain('signed: report.signature.json');
    expect(signed.stdout).toContain(`key: ${signingKeyId(publicKey)}`);
    const record = JSON.parse(await readFile(join(dir, 'report.signature.json'), 'utf8'));
    expect(record.subject.decision).toBe('promote');

    const verified = await runCli(['verify', '--report', 'report.json', '--public-key', 'other.pub.pem', 'trusted.pub.pem'], dir);
    expect(verified.code, verified.stderr).toBe(0);
    expect(verified.stdout).toContain(`verified: ${report.decisionStatement}`);

    const untrusted = await runCli(['verify', '--report', 'report.json', '--public-key', 'other.pub.pem'], dir);
    expect(untrusted.code).toBe(1);
    expect(untrusted.stderr).toContain('not verified (untrusted_key)');

    const fromEnv = await runCli(
      ['sign', '--report', 'report.json', '--out', 'env.signature.json'],
      dir,
      { DAILIES_SIGNING_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string },
    );
    expect(fromEnv.code, fromEnv.stderr).toBe(0);
    expect(fromEnv.stdout).not.toContain('PRIVATE KEY');

    await writeFile(reportPath, Buffer.concat([bytes, Buffer.from('\n')]));
    const tampered = await runCli(['verify', '--report', 'report.json', '--public-key', 'trusted.pub.pem'], dir);
    expect(tampered.code).toBe(1);
    expect(tampered.stderr).toContain('not verified (report_bytes_mismatch)');

    const noKey = await runCli(['sign', '--report', 'report.json'], dir, { DAILIES_SIGNING_KEY: '' });
    expect(noKey.code).toBe(2);
    expect(noKey.stderr).toContain('no signing key');

    const missingSignature = await runCli(
      ['verify', '--report', 'report.json', '--signature', 'absent.json', '--public-key', 'trusted.pub.pem'],
      dir,
    );
    expect(missingSignature.code).toBe(2);
    expect(missingSignature.stderr).toContain('could not read the signature absent.json');
  });
});
