import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseSingleConfig } from '../src/config.js';
import { explainReportDecision, singleReportSchema } from '../src/report.js';
import { runShadow } from '../src/runner.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => (data += chunk));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

/**
 * A judge that answers each input from a script, one entry per call: `true`
 * or `false` is a verdict, a number is an HTTP error status.
 */
let judgeScript = new Map<string, Array<boolean | number>>();
let judgeServer: Server;
let judgeUrl: string;

beforeAll(async () => {
  judgeServer = createServer(async (req, res) => {
    const body = JSON.parse(await readBody(req)) as { input: string };
    const next = judgeScript.get(body.input)?.shift() ?? true;
    if (typeof next === 'number') {
      res.writeHead(next).end('scripted failure');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ score: next ? 1 : 0, pass: next }));
  });
  judgeUrl = await new Promise<string>((resolve) => {
    judgeServer.listen(0, '127.0.0.1', () => {
      const address = judgeServer.address();
      if (address === null || typeof address === 'string') throw new Error('no port');
      resolve(`http://127.0.0.1:${address.port}/judge`);
    });
  });
});

afterAll(() => {
  judgeServer.closeAllConnections();
  judgeServer.close();
});

async function config(ids: string[], overrides: Record<string, unknown> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dailies-error-model-'));
  tempDirs.push(dir);
  const path = join(dir, 'inputs.jsonl');
  const bytes = ids.map((id) => JSON.stringify({ id, input: id, baseline_label: 'pass' })).join('\n') + '\n';
  await writeFile(path, bytes);
  return parseSingleConfig({
    contract: 'dailies/single-config/v1',
    schemaVersion: 1,
    inputs: { type: 'jsonl', path, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` },
    scope: {
      id: 'votes-regression',
      kind: 'regression_corpus',
      expectedItems: ids.length,
      collectionProcedure: 'Authored error-model test cases.',
      population: 'Synthetic items.',
      timeWindow: { kind: 'not_applicable', reason: 'Synthetic corpus.' },
    },
    candidate: { type: 'command', template: 'printf %s {input}' },
    judge: { type: 'http', url: judgeUrl },
    thresholds: { minPassRate: 0.5, maxRegressions: 5 },
    trustPolicy: {
      admissibleClasses: ['self_reported'],
      selfReportedOverride: { reason: 'Scripted test judge.' },
    },
    concurrency: 1,
    timeoutMs: 5_000,
    output: { dir: join(dir, 'out') },
    ...overrides,
  });
}

describe('error model and availability configuration (ADR-0011, ADR-0012)', () => {
  const base = {
    contract: 'dailies/single-config/v1',
    schemaVersion: 1,
    inputs: { type: 'jsonl', path: 'cases.jsonl', digest: `sha256:${'0'.repeat(64)}` },
    scope: {
      id: 'scope',
      kind: 'regression_corpus',
      expectedItems: 1,
      collectionProcedure: 'Authored.',
      population: 'Synthetic.',
      timeWindow: { kind: 'not_applicable', reason: 'Synthetic.' },
    },
    candidate: { type: 'command', template: 'printf %s {input}' },
    judge: { type: 'http', url: 'http://127.0.0.1:1/judge' },
    thresholds: { minPassRate: 1, maxRegressions: 0 },
    output: { dir: 'out' },
  };

  it('defaults to verdicts taken as truth and missing evidence for candidate availability', () => {
    const parsed = parseSingleConfig(base);
    expect(parsed.errorModel).toEqual({ kind: 'none' });
    expect(parsed.availability).toEqual({ candidate: 'missing_evidence' });
  });

  it.each([
    ['an even vote count', { errorModel: { kind: 'votes', votesPerItem: 4 } }],
    ['more than 5 votes', { errorModel: { kind: 'votes', votesPerItem: 7 } }],
    ['a single vote', { errorModel: { kind: 'votes', votesPerItem: 1 } }],
    ['a declared rate of one half', { errorModel: { kind: 'declared', falsePassRate: 0.5, falseFailRate: 0.1 } }],
    ['a negative declared rate', { errorModel: { kind: 'declared', falsePassRate: -0.1, falseFailRate: 0.1 } }],
    ['votes with the exact-match judge', { judge: { type: 'exact-match' }, errorModel: { kind: 'votes', votesPerItem: 3 } }],
    ['declared rates with the exact-match judge', {
      judge: { type: 'exact-match' },
      errorModel: { kind: 'declared', falsePassRate: 0.01, falseFailRate: 0.01 },
    }],
    ['an unknown availability attribution', { availability: { candidate: 'ignore' } }],
    ['a missing-fraction cap above 1', { availability: { candidate: 'missing_evidence', maxMissingFraction: 1.5 } }],
  ])('rejects %s', (_name, overrides) => {
    expect(() => parseSingleConfig({ ...base, ...overrides })).toThrow();
  });
});

describe('repeated judge votes (ADR-0011)', () => {
  it('records every vote, decides each item by majority, and states the vote error bound', async () => {
    judgeScript = new Map([
      ['a', [true, false, true]],
      ['b', [false, false, true]],
      ['c', [true, true, true]],
    ]);
    const report = await runShadow(await config(['a', 'b', 'c'], {
      errorModel: { kind: 'votes', votesPerItem: 3 },
      thresholds: { minPassRate: 0.5, maxRegressions: 1 },
    }));
    expect(report.items.map((item) => item.votes?.map((vote) => vote.judge.pass))).toEqual([
      [true, false, true],
      [false, false, true],
      [true, true, true],
    ]);
    expect(report.items.map((item) => item.pass)).toEqual([true, false, true]);
    expect(report.items[0]!.judge).toEqual({ score: 2 / 3, pass: true, reason: 'majority of 3 votes: 2 pass, 1 fail' });
    expect(report.items[0]!.attempts.judge).toBeUndefined();
    expect(report.decisionBasis.errorModel).toMatchObject({
      kind: 'votes',
      votesPerItem: 3,
      votedItems: 3,
      splitItems: 2,
    });
    // Two split items of three cannot bound the vote error below one half.
    expect(report.decisionBasis.errorModel).toMatchObject({ voteErrorRateUpper: 0.5, majorityErrorRateUpper: 0.5 });
    expect(report.decision).toBe('inconclusive');
    expect(explainReportDecision(report).rule).toBe('insufficient_to_decide');
    expect(singleReportSchema.safeParse(JSON.parse(JSON.stringify(report))).success).toBe(true);
  });

  it('keeps the earlier votes when a later vote is unavailable, and treats the item as missing', async () => {
    // Unscripted items vote pass unanimously; the vote error bound needs
    // enough voted items to be informative.
    judgeScript = new Map([['d', [true, 503, 503]]]);
    const ids = [...Array.from({ length: 30 }, (_, index) => `item-${index}`), 'd'];
    const report = await runShadow(await config(ids, {
      errorModel: { kind: 'votes', votesPerItem: 3 },
      thresholds: { minPassRate: 0.9, maxRegressions: 3 },
    }));
    const missing = report.items[30]!;
    expect(missing).toMatchObject({ outcome: 'error', errorStage: 'judge', errorKind: 'http' });
    expect(missing.error).toMatch(/^judge vote 2 of 3 failed after 2 attempt\(s\)/);
    expect(missing.votes?.map((vote) => vote.judge.pass)).toEqual([true]);
    expect(missing.attempts.judge?.map((attempt) => attempt.outcome)).toEqual(['error', 'error']);
    expect(report.decisionBasis.missingItems).toEqual(['d']);
    expect(report.decisionBasis.errorModel).toMatchObject({ votedItems: 30, splitItems: 0 });
    // At worst 29 of the 30 unanimous items are true passes and the missing
    // item fails: 29 of 31 still clears 90%, so the gap cannot change the decision.
    expect(report.decisionBasis.bounds?.passCount).toEqual({ min: 29, max: 31 });
    expect(report.decision).toBe('promote');
    expect(singleReportSchema.safeParse(JSON.parse(JSON.stringify(report))).success).toBe(true);
  });

  it('keeps a vote that breaks the judge contract an integrity failure', async () => {
    judgeScript = new Map([['a', [true, 400]], ['b', [true, true, true]]]);
    const report = await runShadow(await config(['a', 'b'], { errorModel: { kind: 'votes', votesPerItem: 3 } }));
    expect(report.items[0]).toMatchObject({ outcome: 'error', errorStage: 'judge' });
    expect(report.decisionBasis.missingItems).toEqual([]);
    expect(report.decision).toBe('inconclusive');
    expect(explainReportDecision(report).rule).toBe('evaluator_or_protocol_failure');
  });
});

describe('declared evaluator error rates (ADR-0011)', () => {
  it('records the declared rates as self-reported and widens the bounds by them', async () => {
    judgeScript = new Map();
    const ids = Array.from({ length: 40 }, (_, index) => `item-${index}`);
    const report = await runShadow(await config(ids, {
      errorModel: { kind: 'declared', falsePassRate: 0.02, falseFailRate: 0.02 },
      thresholds: { minPassRate: 0.9, maxRegressions: 4 },
    }));
    expect(report.decisionBasis.errorModel).toEqual({
      kind: 'declared',
      falsePassRate: 0.02,
      falseFailRate: 0.02,
      trustClass: 'self_reported',
    });
    expect(report.decision).toBe('promote');
    expect(report.decisionBasis.bounds!.passCount.min).toBeLessThan(40);
    expect(report.decisionBasis.bounds!.passCount.max).toBe(40);
  });
});

describe('decision basis tamper evidence', () => {
  it('rejects a report whose votes, majority, error model, or bounds were edited', async () => {
    judgeScript = new Map([['a', [true, false, true]], ['b', [true, true, true]], ['c', [true, true, 503, 503]]]);
    const report = await runShadow(await config(['a', 'b', 'c'], {
      errorModel: { kind: 'votes', votesPerItem: 3 },
      thresholds: { minPassRate: 0.5, maxRegressions: 2 },
    }));
    expect(singleReportSchema.safeParse(JSON.parse(JSON.stringify(report))).success).toBe(true);
    const mutations: Array<[string, (candidate: Record<string, any>) => void]> = [
      ['a vote verdict', (candidate) => { candidate.items[0].votes[1].judge = { score: 1, pass: true }; }],
      ['the majority verdict', (candidate) => { candidate.items[0].judge.pass = false; }],
      ['a dropped vote', (candidate) => { candidate.items[0].votes.pop(); }],
      ['a single-call ledger beside votes', (candidate) => { candidate.items[1].attempts.judge = candidate.items[1].votes[0].attempts; }],
      ['the error model kind', (candidate) => { candidate.decisionBasis.errorModel = { kind: 'none' }; }],
      ['the split count', (candidate) => { candidate.decisionBasis.errorModel.splitItems = 0; }],
      ['the missing items', (candidate) => { candidate.decisionBasis.missingItems = []; }],
      ['the bounds', (candidate) => { candidate.decisionBasis.bounds.passCount.min += 1; }],
      ['the work order', (candidate) => { candidate.decisionBasis.workOrder = []; }],
    ];
    for (const [name, mutate] of mutations) {
      const candidate = JSON.parse(JSON.stringify(report)) as Record<string, any>;
      mutate(candidate);
      expect(singleReportSchema.safeParse(candidate).success, name).toBe(false);
    }
  });
});
