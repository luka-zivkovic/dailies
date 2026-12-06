import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseSingleConfig } from '../src/config.js';
import { parseSuiteConfig } from '../src/suite-config.js';
import { syncInputDigest } from '../src/digest.js';
import { IMPORT_ADAPTERS } from '../src/imported-results.js';
import { singleReportSchema, type SingleReport } from '../src/report.js';
import { runShadow } from '../src/runner.js';

const projectRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const cliPath = join(projectRoot, 'dist', 'cli.js');
const exampleDir = join(projectRoot, 'fixtures', 'examples', 'imported');
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const sha = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`;
const FIXED = () => new Date('2026-12-06T12:00:00.000Z');

const IDS = ['case-1', 'case-2', 'case-3', 'case-4'];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dailies-imported-'));
  tempDirs.push(dir);
  return dir;
}

/** A corpus whose baseline passes everything, and a result file next to it. */
async function setup(
  results: unknown,
  judge: Record<string, unknown>,
  overrides: Record<string, unknown> = {},
) {
  const dir = await tempDir();
  const jsonl = IDS.map((id) => JSON.stringify({ id, input: `question ${id}`, baseline_label: 'pass' })).join('\n') + '\n';
  await writeFile(join(dir, 'cases.jsonl'), jsonl);
  const resultsText = JSON.stringify(results, null, 2);
  await writeFile(join(dir, 'results.json'), resultsText);
  const raw = {
    contract: 'dailies/single-config/v1',
    schemaVersion: 1,
    inputs: { type: 'jsonl', path: join(dir, 'cases.jsonl'), digest: sha(jsonl) },
    scope: {
      id: 'imported-test',
      kind: 'regression_corpus',
      expectedItems: IDS.length,
      collectionProcedure: 'Authored import test cases.',
      population: 'Synthetic items.',
      timeWindow: { kind: 'not_applicable', reason: 'Synthetic corpus.' },
    },
    candidate: { type: 'imported' },
    judge: { type: 'imported', path: join(dir, 'results.json'), digest: sha(resultsText), ...judge },
    thresholds: { minPassRate: 0.75, maxRegressions: 1 },
    trustPolicy: {
      admissibleClasses: ['self_reported'],
      selfReportedOverride: { reason: 'Authored platform results.' },
    },
    output: { dir: join(dir, 'out') },
    ...overrides,
  };
  return { dir, raw, config: () => parseSingleConfig(raw) };
}

interface PromptfooRow {
  id: string;
  pass?: boolean;
  error?: boolean;
  provider?: string;
  namedScores?: Record<string, number>;
  repeatIndex?: number;
}

/** Rows shaped like promptfoo 0.127.0 EvaluateResult, in an OutputFile. */
function promptfooFile(rows: PromptfooRow[], version = 3) {
  return {
    evalId: 'eval-test',
    results: {
      version,
      timestamp: '2026-12-06T10:00:00.000Z',
      prompts: [],
      results: rows.map((row, testIdx) => {
        const pass = row.error !== true && row.pass !== false;
        return {
          promptIdx: 0,
          testIdx,
          testCase: { vars: { id: row.id } },
          promptId: 'p1',
          provider: { id: `exec:${row.provider ?? 'candidate'}`, label: row.provider ?? 'candidate' },
          prompt: { raw: 'Answer {{id}}', label: 'answer' },
          vars: { id: row.id },
          response: row.error === true ? undefined : { output: `answer ${row.id}` },
          // promptfoo writes the assertion reason into `error` when a check fails.
          error: row.error === true ? 'provider timed out' : pass ? null : 'expected a refund policy',
          failureReason: row.error === true ? 2 : pass ? 0 : 1,
          success: pass,
          score: pass ? 1 : 0,
          latencyMs: 10,
          gradingResult: row.error === true ? null : { pass, score: pass ? 1 : 0, reason: pass ? 'ok' : 'expected a refund policy' },
          namedScores: row.namedScores ?? {},
          ...(row.repeatIndex === undefined ? {} : { repeatIndex: row.repeatIndex }),
        };
      }),
      stats: { successes: 0, failures: 0, errors: 0 },
    },
    config: {},
    shareableUrl: null,
  };
}

const PROMPTFOO = { kind: 'promptfoo-results', caseKey: 'vars.id', outcome: { kind: 'platform_pass' } };

function expectValid(report: SingleReport): SingleReport {
  return singleReportSchema.parse(JSON.parse(JSON.stringify(report)));
}

describe('promptfoo-results import', () => {
  it('decides on the platform pass/fail and records the import', async () => {
    const results = promptfooFile([{ id: 'case-1' }, { id: 'case-2' }, { id: 'case-3' }, { id: 'case-4', pass: false }]);
    const { config } = await setup(results, PROMPTFOO);
    const report = expectValid(await runShadow(config(), { now: FIXED }));
    expect(report.decision).toBe('promote');
    expect(report.judgeType).toBe('imported');
    expect(report.trust).toMatchObject({ class: 'self_reported', derivation: 'promptfoo_results_v1', admissible: true });
    expect(report.importedEvidence).toMatchObject({
      kind: 'promptfoo-results',
      adapter: IMPORT_ADAPTERS['promptfoo-results'],
      caseKey: 'vars.id',
      casesInFile: 4,
      candidateExecution: 'producer_asserted',
    });
    expect(report.items.every((item) => item.attempts.candidate === undefined && item.attempts.judge === undefined)).toBe(true);
    const failed = report.items.find((item) => item.id === 'case-4')!;
    expect(failed.outcome).toBe('fail');
    expect(failed.candidate_output).toBe('answer case-4');
    expect(failed.judge?.reason).toContain('expected a refund policy');
  });

  it('is inadmissible without a visible self-reported override', async () => {
    const { config } = await setup(promptfooFile(IDS.map((id) => ({ id }))), PROMPTFOO, { trustPolicy: undefined });
    const report = expectValid(await runShadow(config(), { now: FIXED }));
    expect(report.trust).toMatchObject({ class: 'self_reported', admissible: false });
    expect(report.decision).toBe('inconclusive');
  });

  it('treats an assertion failure as a fail, not as a platform error', async () => {
    // promptfoo sets `error` to the assertion reason with failureReason 1.
    const results = promptfooFile(IDS.map((id) => ({ id, pass: false })));
    const { config } = await setup(results, PROMPTFOO);
    const report = expectValid(await runShadow(config(), { now: FIXED }));
    expect(report.totals.errored).toBe(0);
    expect(report.decision).toBe('block');
  });

  it('makes a platform error an incomplete judge error, so the run is inconclusive', async () => {
    const results = promptfooFile([{ id: 'case-1' }, { id: 'case-2' }, { id: 'case-3' }, { id: 'case-4', error: true }]);
    const { config } = await setup(results, PROMPTFOO);
    const report = expectValid(await runShadow(config(), { now: FIXED }));
    const errored = report.items.find((item) => item.id === 'case-4')!;
    expect(errored).toMatchObject({ outcome: 'error', errorStage: 'judge', errorKind: 'incomplete' });
    expect(errored.error).toContain('provider timed out');
    expect(report.decision).toBe('inconclusive');
    expect(report.decisionBasis.precedence).toBe('evaluator_or_protocol_failure');
  });

  it('selects one provider when the file compares several', async () => {
    const rows = [
      ...IDS.map((id) => ({ id, provider: 'candidate' })),
      ...IDS.map((id) => ({ id, provider: 'production', pass: false })),
    ];
    const selected = await setup(promptfooFile(rows), { ...PROMPTFOO, select: { provider: 'candidate', prompt: 'answer' } });
    const report = expectValid(await runShadow(selected.config(), { now: FIXED }));
    expect(report.decision).toBe('promote');
    expect(report.importedEvidence?.select).toEqual({ provider: 'candidate', prompt: 'answer' });

    const unselected = await setup(promptfooFile(rows), PROMPTFOO);
    await expect(runShadow(unselected.config(), { now: FIXED })).rejects.toThrow(/4 key\(s\) appear on more than one case/);
  });

  it('refuses repeated runs before a decision', async () => {
    const rows = IDS.flatMap((id) => [{ id, repeatIndex: 0 }, { id, repeatIndex: 1 }]);
    const { config } = await setup(promptfooFile(rows), PROMPTFOO);
    await expect(runShadow(config(), { now: FIXED })).rejects.toThrow(/repeated runs and trials need a declared trial rule/);
  });

  it('applies a Dailies threshold to a named score', async () => {
    const scores = [0.9, 0.8, 0.7, 0.2];
    const rows = IDS.map((id, index) => ({ id, namedScores: { relevance: scores[index]! } }));
    const { config } = await setup(promptfooFile(rows), {
      ...PROMPTFOO,
      outcome: { kind: 'score_threshold', metric: 'relevance', minScore: 0.75 },
    });
    const report = expectValid(await runShadow(config(), { now: FIXED }));
    expect(report.items.map((item) => item.outcome)).toEqual(['pass', 'pass', 'fail', 'fail']);
    expect(report.items[2]!.judge).toMatchObject({ score: 0.7, pass: false });
    expect(report.decision).toBe('block');
  });

  it('makes a missing named score an error, not a fail', async () => {
    const rows = IDS.map((id) => ({ id, namedScores: id === 'case-2' ? {} : { relevance: 1 } }));
    const { config } = await setup(promptfooFile(rows), {
      ...PROMPTFOO,
      outcome: { kind: 'score_threshold', metric: 'relevance', minScore: 0.5 },
    });
    const report = expectValid(await runShadow(config(), { now: FIXED }));
    expect(report.items[1]).toMatchObject({ outcome: 'error', errorKind: 'incomplete' });
    expect(report.items[1]!.error).toContain('no numeric relevance');
    expect(report.decision).toBe('inconclusive');
  });

  it('refuses a results file of another summary version', async () => {
    const { config } = await setup(promptfooFile(IDS.map((id) => ({ id })), 2), PROMPTFOO);
    await expect(runShadow(config(), { now: FIXED })).rejects.toThrow(/only promptfoo results files with results.version 3/);
  });
});

describe('mapping onto the declared scope', () => {
  it('lists missing, extra, and keyless cases together', async () => {
    const rows = promptfooFile([{ id: 'case-1' }, { id: 'case-2' }, { id: 'case-9' }]);
    (rows.results.results[0]!.vars as Record<string, unknown>) = {};
    const { config } = await setup(rows, PROMPTFOO);
    const run = runShadow(config(), { now: FIXED });
    await expect(run).rejects.toThrow(/do not map one to one onto the declared scope by vars\.id/);
    await expect(runShadow(config(), { now: FIXED })).rejects.toThrow(
      /1 case\(s\) have no string or integer at vars\.id.*3 declared item\(s\) have no case \("case-1", "case-3", "case-4"\).*1 case key\(s\) are outside the declared scope \("case-9"\)/,
    );
  });

  it('stops on a digest mismatch before reading the cases', async () => {
    const { config, dir } = await setup(promptfooFile(IDS.map((id) => ({ id }))), PROMPTFOO);
    await writeFile(join(dir, 'results.json'), '{"changed": true}');
    await expect(runShadow(config(), { now: FIXED })).rejects.toThrow(/imported results digest mismatch/);
  });
});

describe('deepeval-test-run import', () => {
  const testCase = (id: string, score: number, extra: Record<string, unknown> = {}) => ({
    name: `test_case_${id}`,
    input: `question ${id}`,
    actualOutput: `answer ${id}`,
    flaky: false,
    success: score >= 0.7,
    metricsData: [{ name: 'Answer Relevancy', threshold: 0.7, success: score >= 0.7, score, strictMode: false, flaky: false }],
    order: 0,
    metadata: { id },
    ...extra,
  });
  const DEEPEVAL = { kind: 'deepeval-test-run', caseKey: 'metadata.id', outcome: { kind: 'platform_pass' } };

  it('reads the platform pass/fail from a test run and its wrapped form', async () => {
    const run = { testCases: IDS.map((id) => testCase(id, id === 'case-4' ? 0.4 : 0.9)), conversationalTestCases: [] };
    for (const file of [run, { testRunData: run }]) {
      const { config } = await setup(file, DEEPEVAL);
      const report = expectValid(await runShadow(config(), { now: FIXED }));
      expect(report.trust.derivation).toBe('deepeval_test_run_v1');
      expect(report.items.map((item) => item.outcome)).toEqual(['pass', 'pass', 'pass', 'fail']);
      expect(report.decision).toBe('promote');
    }
  });

  it('thresholds one named metric and makes a metric error an incomplete judge error', async () => {
    const cases = IDS.map((id) => testCase(id, 0.9));
    cases[1]!.metricsData = [{ name: 'Answer Relevancy', error: 'judge model rate limited', strictMode: false, flaky: false } as never];
    const { config } = await setup({ testCases: cases }, {
      ...DEEPEVAL,
      outcome: { kind: 'score_threshold', metric: 'Answer Relevancy', minScore: 0.8 },
    });
    const report = expectValid(await runShadow(config(), { now: FIXED }));
    expect(report.items[1]).toMatchObject({ outcome: 'error', errorStage: 'judge', errorKind: 'incomplete' });
    expect(report.items[1]!.error).toContain('judge model rate limited');
    expect(report.decision).toBe('inconclusive');
  });

  it('refuses conversational test cases', async () => {
    const { config } = await setup({ testCases: IDS.map((id) => testCase(id, 0.9)), conversationalTestCases: [{ name: 'chat' }] }, DEEPEVAL);
    await expect(runShadow(config(), { now: FIXED })).rejects.toThrow(/conversational test cases are not supported/);
  });
});

describe('braintrust-experiment import', () => {
  const rows = (scores: Array<number | null>, rootFlag = true) => IDS.flatMap((id, index) => {
    const root = `root-${index}`;
    return [
      {
        id: `row-${index}`,
        span_id: root,
        root_span_id: root,
        experiment_id: 'exp',
        ...(rootFlag ? { is_root: true } : {}),
        input: { question: id },
        output: `answer ${id}`,
        scores: { Factuality: scores[index] },
        metadata: { caseId: id },
      },
      {
        id: `row-${index}-llm`,
        span_id: `llm-${index}`,
        root_span_id: root,
        experiment_id: 'exp',
        ...(rootFlag ? { is_root: false } : {}),
        output: [{ role: 'assistant', content: 'child span' }],
        scores: null,
        metadata: {},
      },
    ];
  });
  const BRAINTRUST = {
    kind: 'braintrust-experiment',
    caseKey: 'metadata.caseId',
    outcome: { kind: 'score_threshold', metric: 'Factuality', minScore: 0.5 },
  };

  it('reads root spans only, with or without is_root', async () => {
    for (const rootFlag of [true, false]) {
      const { config } = await setup(rows([1, 1, 0.6, 0], rootFlag), BRAINTRUST);
      const report = expectValid(await runShadow(config(), { now: FIXED }));
      expect(report.trust.derivation).toBe('braintrust_experiment_v1');
      expect(report.importedEvidence?.casesInFile).toBe(4);
      expect(report.items.map((item) => item.outcome)).toEqual(['pass', 'pass', 'pass', 'fail']);
      expect(report.items[0]!.candidate_output).toBe('answer case-1');
    }
  });

  it('makes a null score or a recorded error an incomplete judge error', async () => {
    const records = rows([1, null, 1, 1]);
    (records[4] as Record<string, unknown>).error = 'scorer crashed';
    const { config } = await setup(records, BRAINTRUST);
    const report = expectValid(await runShadow(config(), { now: FIXED }));
    expect(report.items[1]).toMatchObject({ outcome: 'error', errorKind: 'incomplete' });
    expect(report.items[2]).toMatchObject({ outcome: 'error', errorKind: 'incomplete' });
    expect(report.items[2]!.error).toContain('scorer crashed');
    expect(report.decision).toBe('inconclusive');
  });
});

describe('imported configuration rules', () => {
  const base = async (judge: Record<string, unknown>, overrides: Record<string, unknown> = {}) =>
    (await setup(promptfooFile(IDS.map((id) => ({ id }))), judge, overrides)).raw;

  it('pairs an imported judge with an imported candidate, both ways', async () => {
    const raw = await base(PROMPTFOO, { candidate: { type: 'command', template: 'printf %s {input}' } });
    expect(() => parseSingleConfig(raw)).toThrow(/an imported judge needs candidate.type imported/);
    const reversed = await base(PROMPTFOO, { judge: { type: 'exact-match' } });
    expect(() => parseSingleConfig(reversed)).toThrow(/an imported judge needs candidate.type imported/);
  });

  it('keeps select to promptfoo, a metric to deepeval thresholds, and braintrust to thresholds', async () => {
    const deepevalSelect = await base({ ...PROMPTFOO, kind: 'deepeval-test-run', select: { provider: 'x' } });
    expect(() => parseSingleConfig(deepevalSelect)).toThrow(/select/);
    const deepevalNoMetric = await base({ ...PROMPTFOO, kind: 'deepeval-test-run', outcome: { kind: 'score_threshold', minScore: 0.5 } });
    expect(() => parseSingleConfig(deepevalNoMetric)).toThrow(/metric/);
    const braintrustPass = await base({ ...PROMPTFOO, kind: 'braintrust-experiment' });
    expect(() => parseSingleConfig(braintrustPass)).toThrow(/score_threshold/);
  });

  it('refuses votes on imports but takes a declared error model', async () => {
    const votes = await base(PROMPTFOO, { errorModel: { kind: 'votes', votesPerItem: 3 } });
    expect(() => parseSingleConfig(votes)).toThrow(/votes/);
    const declared = await base(PROMPTFOO, { errorModel: { kind: 'declared', falsePassRate: 0.01, falseFailRate: 0.01 } });
    expect(parseSingleConfig(declared).errorModel.kind).toBe('declared');
  });

  it('keeps imports out of the suite format', async () => {
    const suite = JSON.parse(await readFile(join(projectRoot, 'fixtures', 'examples', 'suite', 'dailies.config.json'), 'utf8'));
    expect(() => parseSuiteConfig(suite)).not.toThrow();
    expect(() => parseSuiteConfig({ ...suite, candidate: { type: 'imported' } })).toThrow();
  });

  it('refuses an import kind without an adapter', async () => {
    const raw = await base(PROMPTFOO);
    expect(() => parseSingleConfig({ ...raw, judge: { ...(raw.judge as object), kind: 'langsmith-runs' } })).toThrow();
  });
});

describe('imported report validation', () => {
  async function validReport(): Promise<Record<string, any>> {
    const scores = [0.9, 0.8, 0.9, 0.2];
    const rows = IDS.map((id, index) => ({ id, namedScores: { relevance: scores[index]! } }));
    const { config } = await setup(promptfooFile(rows), {
      ...PROMPTFOO,
      outcome: { kind: 'score_threshold', metric: 'relevance', minScore: 0.5 },
    });
    return JSON.parse(JSON.stringify(await runShadow(config(), { now: FIXED })));
  }

  const tampers: Array<[string, (report: Record<string, any>) => void, RegExp]> = [
    ['a fabricated candidate ledger', (r) => {
      r.items[0].attempts.candidate = [{ attempt: 1, outcome: 'success', startedAt: r.startedAt, finishedAt: r.startedAt }];
    }, /attempt ledgers/],
    ['a deterministic trust derivation', (r) => { r.trust.derivation = 'exact_match_v1'; }, /trust path must be derived as promptfoo_results_v1/],
    ['a pass below minScore', (r) => { r.items[3].outcome = 'pass'; r.items[3].judge.pass = true; }, /minScore 0.5/],
    ['a case count that does not map one to one', (r) => { r.importedEvidence.casesInFile = 5; }, /exactly one declared item/],
    ['another adapter version', (r) => { r.importedEvidence.adapter = 'dailies/import-promptfoo-results/v0'; }, /dailies\/import-promptfoo-results\/v1/],
    ['a missing import record', (r) => { delete r.importedEvidence; }, /must record what it imported/],
  ];

  it.each(tampers)('rejects %s', async (_name, mutate, message) => {
    const report = await validReport();
    expect(singleReportSchema.safeParse(report).success).toBe(true);
    mutate(report);
    const parsed = singleReportSchema.safeParse(report);
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toMatch(message);
  });

  it('rejects a platform error recorded as a candidate failure', async () => {
    const results = promptfooFile([{ id: 'case-1' }, { id: 'case-2' }, { id: 'case-3' }, { id: 'case-4', error: true }]);
    const { config } = await setup(results, PROMPTFOO);
    const report = JSON.parse(JSON.stringify(await runShadow(config(), { now: FIXED })));
    report.items[3].errorStage = 'candidate';
    expect(JSON.stringify(singleReportSchema.safeParse(report).error?.issues)).toMatch(/incomplete judge-stage error/);
  });
});

describe('imported examples and the CLI', () => {
  function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      execFile(process.execPath, [cliPath, ...args], { timeout: 60_000 }, (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') {
          reject(error);
          return;
        }
        resolve({ code: error && typeof error.code === 'number' ? error.code : 0, stdout, stderr });
      });
    });
  }

  it.each(['promptfoo', 'deepeval', 'braintrust'])('promotes the bundled %s example', async (name) => {
    const dir = await tempDir();
    await cp(exampleDir, dir, { recursive: true });
    const result = await runCli(['--config', join(dir, `${name}.config.json`)]);
    expect(result.stderr).toBe('');
    expect(result.code).toBe(0);
    const report = singleReportSchema.parse(JSON.parse(await readFile(join(dir, 'dailies-out', name, 'report.json'), 'utf8')));
    expect(report.decision).toBe('promote');
    expect(report.trust.class).toBe('self_reported');
    expect(report.importedEvidence?.path).toBe(join(dir, report.importedEvidence!.path.split('/').at(-1)!));
    expect(report.totals).toMatchObject({ total: 6, evaluated: 6, passed: 5 });
    expect(report.totals.comparisonCounts).toMatchObject({ regression: 1, improvement: 2 });
  });

  it('re-pins judge.digest with dailies digest and hints at it on a mismatch', async () => {
    const dir = await tempDir();
    await cp(exampleDir, dir, { recursive: true });
    const configPath = join(dir, 'promptfoo.config.json');
    const resultsPath = join(dir, 'promptfoo-results.json');
    await writeFile(resultsPath, (await readFile(resultsPath, 'utf8')).replace('Refund answers', 'Refund answers, rerun'));

    const mismatch = await runCli(['--config', configPath]);
    expect(mismatch.code).toBe(2);
    expect(mismatch.stderr).toContain('imported results digest mismatch');
    expect(mismatch.stderr).toContain(`run \`dailies digest --config ${configPath}\` to re-pin judge.digest`);

    const checked = await syncInputDigest(configPath, { check: true });
    expect(checked.matches).toBe(false);
    expect(checked.importedResults?.digest.declared).not.toBe(checked.importedResults?.digest.observed);

    const before = await readFile(configPath, 'utf8');
    const synced = await syncInputDigest(configPath);
    expect(synced.written).toBe(true);
    const after = await readFile(configPath, 'utf8');
    expect(JSON.parse(after).judge.digest).toBe(synced.importedResults!.digest.observed);
    // Only the judge digest changed.
    expect(after.replace(synced.importedResults!.digest.observed, synced.importedResults!.digest.declared!)).toBe(before);
    expect((await runCli(['--config', configPath])).code).toBe(0);
  });
});
