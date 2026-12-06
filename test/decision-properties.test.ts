import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SingleConfig } from '../src/config.js';
import {
  compareOutcome,
  decideDecision,
  type Comparison,
  type DecisionInputs,
  type ItemResult,
} from '../src/report.js';
import { runShadow } from '../src/runner.js';
import { singleContractForPath } from './single-fixture.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const ok = [{ attempt: 1, outcome: 'success' as const }];

/** A judged item against a stated baseline label. */
function judgedItem(id: string, pass: boolean, baseline: 'pass' | 'fail'): ItemResult {
  const outcome = pass ? 'pass' : 'fail';
  const comparison: Comparison = compareOutcome(baseline, outcome);
  return {
    id,
    input: id,
    baseline_label: baseline,
    candidate_output: id,
    judge: { score: pass ? 1 : 0, pass },
    outcome,
    pass,
    comparison,
    regression: comparison === 'regression',
    trustClass: 'self_reported',
    attempts: { candidate: ok, judge: ok },
  };
}

/** A judge-stage availability failure: missing evidence under ADR-0012. */
function missingItem(id: string, baseline: 'pass' | 'fail'): ItemResult {
  return {
    id,
    input: id,
    baseline_label: baseline,
    candidate_output: id,
    error: 'judge timed out',
    outcome: 'error',
    errorStage: 'judge',
    errorKind: 'timeout',
    pass: false,
    comparison: 'unpaired',
    regression: false,
    attempts: { candidate: ok, judge: [{ attempt: 1, outcome: 'error', errorKind: 'timeout', retryable: true }] },
  };
}

/** `passed` stable passes, `regressions` regressions, and stable fails for the rest. */
function completeItems(total: number, passed: number, regressions: number): ItemResult[] {
  return Array.from({ length: total }, (_, index) => index < passed
    ? judgedItem(`item-${index}`, true, 'pass')
    : judgedItem(`item-${index}`, false, index < passed + regressions ? 'pass' : 'fail'));
}

function decideOn(
  items: ItemResult[],
  thresholds: { minPassRate: number; maxRegressions: number },
  trustAdmissible = true,
  errorModel: DecisionInputs['errorModel'] = { kind: 'none' },
) {
  return decideDecision({
    items,
    thresholds,
    trustAdmissible,
    errorModel,
    availability: { candidate: 'missing_evidence' },
  });
}

async function writeInputs(lines: object[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dailies-properties-'));
  tempDirs.push(dir);
  const path = join(dir, 'inputs.jsonl');
  await writeFile(path, lines.map((line) => JSON.stringify(line)).join('\n') + '\n', 'utf8');
  return path;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('server did not bind');
      resolve(address.port);
    });
  });
}

function closeServer(server: Server): void {
  server.closeAllConnections();
  server.close();
}

function exactConfig(
  path: string,
  concurrency: number,
  thresholds = { minPassRate: 1, maxRegressions: 0 },
): SingleConfig {
  return {
    ...singleContractForPath(path),
    candidate: { type: 'command', template: 'printf %s {input}' },
    judge: { type: 'exact-match' },
    thresholds,
    concurrency,
    timeoutMs: 2_000,
    output: { dir: 'unused' },
  };
}

describe('paired comparison semantics', () => {
  it.each([
    ['pass', 'pass', 'stable_pass'],
    ['pass', 'fail', 'regression'],
    ['fail', 'pass', 'improvement'],
    ['fail', 'fail', 'stable_fail'],
    [undefined, 'pass', 'unpaired'],
    [undefined, 'fail', 'unpaired'],
    ['pass', 'error', 'unpaired'],
  ] as const)('%s → %s is %s', (baseline, outcome, expected) => {
    expect(compareOutcome(baseline, outcome)).toBe(expected);
  });

  it('never infers a passing baseline from baseline_output alone', async () => {
    const path = await writeInputs([
      { id: 'output-only', input: 'candidate', baseline_output: 'production' },
    ]);
    const report = await runShadow(exactConfig(path, 1));
    expect(report.decision).toBe('block');
    expect(report.items[0]).toMatchObject({
      outcome: 'fail',
      comparison: 'unpaired',
      regression: false,
    });
    expect(report.totals).toMatchObject({
      regressions: 0,
      comparisonCounts: { unpaired: 1 },
    });
  });

  it('keeps stable fails visible in pass rate and requires explicit threshold tolerance', async () => {
    const path = await writeInputs([
      {
        id: 'known-failure',
        input: 'still-bad',
        baseline_label: 'fail',
        baseline_output: 'different',
      },
    ]);
    const strict = await runShadow(exactConfig(path, 1));
    const tolerant = await runShadow(
      exactConfig(path, 1, { minPassRate: 0, maxRegressions: 0 }),
    );
    expect(strict.decision).toBe('block');
    expect(tolerant.decision).toBe('promote');
    expect(tolerant.totals).toMatchObject({
      passRate: 0,
      regressions: 0,
      comparisonCounts: { stable_fail: 1 },
    });
  });

  it('counts an explicitly failing baseline that now passes as an improvement', async () => {
    const path = await writeInputs([
      {
        id: 'fixed',
        input: 'good-now',
        baseline_label: 'fail',
        baseline_output: 'good-now',
      },
    ]);
    const report = await runShadow(exactConfig(path, 1));
    expect(report.decision).toBe('promote');
    expect(report.items[0]).toMatchObject({ comparison: 'improvement', regression: false });
    expect(report.totals.comparisonCounts.improvement).toBe(1);
  });
});

describe('decision monotonicity', () => {
  it('never improves a decision when thresholds get stricter', () => {
    const rates = [0, 0.25, 0.5, 0.75, 1];
    for (let total = 1; total <= 12; total += 1) {
      for (let passed = 0; passed <= total; passed += 1) {
        for (let regressions = 0; regressions <= total - passed; regressions += 1) {
          const items = completeItems(total, passed, regressions);
          for (const lenientRate of rates) {
            for (const strictRate of rates.filter((rate) => rate >= lenientRate)) {
              for (let strictMax = 0; strictMax <= 3; strictMax += 1) {
                for (let lenientMax = strictMax; lenientMax <= 3; lenientMax += 1) {
                  const lenientDecision = decideOn(items, { minPassRate: lenientRate, maxRegressions: lenientMax });
                  const strictDecision = decideOn(items, { minPassRate: strictRate, maxRegressions: strictMax });
                  if (strictDecision === 'promote') {
                    expect(lenientDecision).toBe('promote');
                  }
                }
              }
            }
          }
        }
      }
    }
  });

  it('never turns promotion into block when a failure becomes a pass', () => {
    for (let total = 2; total <= 20; total += 1) {
      for (let passed = 0; passed < total; passed += 1) {
        for (let regressions = 0; regressions <= total - passed; regressions += 1) {
          const before = completeItems(total, passed, regressions);
          const after = completeItems(total, passed + 1, Math.max(0, regressions - 1));
          for (const minPassRate of [0, 0.5, 0.8, 1]) {
            for (const maxRegressions of [0, 1, 3]) {
              const thresholds = { minPassRate, maxRegressions };
              if (decideOn(before, thresholds) === 'promote') {
                expect(decideOn(after, thresholds)).toBe('promote');
              }
            }
          }
        }
      }
    }
  });

  it('never promotes complete self-reported evidence without admission', () => {
    for (let total = 1; total <= 20; total += 1) {
      for (let passed = 0; passed <= total; passed += 1) {
        const items = completeItems(total, passed, 0);
        for (const minPassRate of [0, 0.5, 0.8, 1]) {
          expect(decideOn(items, { minPassRate, maxRegressions: total }, false)).not.toBe('promote');
        }
      }
    }
  });

  it('keeps candidate failure blocking but makes judge/protocol integrity failure inconclusive', () => {
    const candidateFailure: ItemResult = {
      id: 'failed',
      input: 'failed',
      error: 'candidate exited 1',
      outcome: 'error',
      errorStage: 'candidate',
      errorKind: 'execution',
      pass: false,
      comparison: 'unpaired',
      regression: false,
      attempts: { candidate: [{ attempt: 1, outcome: 'error', errorKind: 'execution', retryable: false }] },
    };
    const items = [judgedItem('passed', true, 'pass'), candidateFailure];
    expect(decideOn(items, { minPassRate: 0, maxRegressions: 9 })).toBe('block');

    const protocolFailure: ItemResult = {
      ...candidateFailure,
      id: 'protocol',
      errorKind: 'protocol',
      attempts: { candidate: [{ attempt: 1, outcome: 'error', errorKind: 'protocol', retryable: false }] },
    };
    expect(decideOn([...items, protocolFailure], { minPassRate: 0, maxRegressions: 9 })).toBe('inconclusive');
  });

  it('decides with missing items only when every completion of them agrees (ADR-0012)', () => {
    const thresholdsGrid = [0, 0.5, 0.75, 1].flatMap((minPassRate) =>
      [0, 1, 2].map((maxRegressions) => ({ minPassRate, maxRegressions })));
    // Every corpus of up to 6 items: each item passes, fails, or is missing, against either baseline.
    const states = ['pass', 'fail', 'missing'] as const;
    for (let size = 1; size <= 4; size += 1) {
      for (let code = 0; code < 6 ** size; code += 1) {
        let rest = code;
        const shape = Array.from({ length: size }, () => {
          const digit = rest % 6;
          rest = Math.floor(rest / 6);
          return { state: states[digit % 3]!, baseline: digit < 3 ? 'pass' as const : 'fail' as const };
        });
        const missing = shape.flatMap((entry, index) => (entry.state === 'missing' ? [index] : []));
        if (missing.length === 0 || missing.length === size) continue;
        const items = shape.map((entry, index) => entry.state === 'missing'
          ? missingItem(`item-${index}`, entry.baseline)
          : judgedItem(`item-${index}`, entry.state === 'pass', entry.baseline));
        for (const thresholds of thresholdsGrid) {
          const decision = decideOn(items, thresholds);
          if (decision === 'inconclusive') continue;
          // Every true completion of the missing items must reach the same decision.
          for (let mask = 0; mask < 2 ** missing.length; mask += 1) {
            const completed = items.map((item, index) => {
              const position = missing.indexOf(index);
              return position < 0 ? item : judgedItem(item.id, ((mask >> position) & 1) === 1, shape[index]!.baseline);
            });
            expect(decideOn(completed, thresholds)).toBe(decision);
          }
        }
      }
    }
  }, 60_000);

  it('never decides under an error model what the error-free model decides otherwise (ADR-0011)', () => {
    for (const total of [20, 60]) {
      for (let passed = 0; passed <= total; passed += Math.max(1, Math.floor(total / 15))) {
        for (const regressions of [0, 1, 3]) {
          if (passed + regressions > total) continue;
          const items = completeItems(total, passed, regressions);
          for (const thresholds of [{ minPassRate: 0.5, maxRegressions: 1 }, { minPassRate: 0.9, maxRegressions: 2 }]) {
            const exact = decideOn(items, thresholds);
            for (const rate of [0.01, 0.05, 0.1, 0.2]) {
              const noisy = decideOn(items, thresholds, true, { kind: 'declared', falsePassRate: rate, falseFailRate: rate });
              if (noisy !== 'inconclusive') expect(noisy).toBe(exact);
            }
          }
        }
      }
    }
  });
});

describe('output determinism across concurrency', () => {
  it('preserves input order and bytes despite provably out-of-order HTTP completion', async () => {
    const path = await writeInputs(
      Array.from({ length: 40 }, (_, index) => ({
        id: `item-${String(index).padStart(2, '0')}`,
        input: `value-${index}`,
        baseline_label: 'pass',
        baseline_output: `value-${index}`,
      })),
    );
    const executions = new Map<string, { inFlight: number; maxInFlight: number; completed: string[] }>();
    const candidateServer = createServer(async (req, res) => {
      const run = req.headers['x-test-run'];
      if (typeof run !== 'string') throw new Error('missing x-test-run header');
      const state = executions.get(run) ?? { inFlight: 0, maxInFlight: 0, completed: [] };
      executions.set(run, state);
      state.inFlight += 1;
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
      const body = JSON.parse(await readBody(req)) as { prompt: string };
      const index = Number(body.prompt.slice('value-'.length));
      // Every group starts with a deliberately slow item, so concurrency > 1
      // must complete a later input first. This proves the pool actually overlaps.
      await new Promise((resolve) => setTimeout(resolve, index % 4 === 0 ? 30 : 1));
      state.completed.push(body.prompt);
      state.inFlight -= 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ output: body.prompt }));
    });
    const port = await listen(candidateServer);
    const now = () => new Date('2026-08-21T12:00:00.000Z');
    try {
      const reports = [];
      for (const concurrency of [1, 4, 32]) {
        const config = exactConfig(path, concurrency);
        config.candidate = {
          type: 'http',
          url: `http://127.0.0.1:${port}/candidate`,
          headers: { 'x-test-run': String(concurrency) },
          bodyTemplate: '{"prompt": {input}}',
        };
        reports.push(await runShadow(config, { now }));
      }

      expect(executions.get('1')?.maxInFlight).toBe(1);
      expect(executions.get('4')?.maxInFlight).toBeGreaterThan(1);
      expect(executions.get('32')?.maxInFlight).toBeGreaterThan(1);
      const inputOrder = reports[0]!.items.map((item) => item.input);
      expect(executions.get('4')?.completed).not.toEqual(inputOrder);
      expect(executions.get('32')?.completed).not.toEqual(inputOrder);
      expect(reports[1]!.items.map((item) => item.input)).toEqual(inputOrder);
      expect(reports[2]!.items.map((item) => item.input)).toEqual(inputOrder);
      expect(JSON.stringify(reports[1])).toBe(JSON.stringify(reports[0]));
      expect(JSON.stringify(reports[2])).toBe(JSON.stringify(reports[0]));
    } finally {
      closeServer(candidateServer);
    }
  });
});
