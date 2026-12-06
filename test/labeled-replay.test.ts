import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';

type Vote = boolean | null;
interface Response { id: string; model: string; sourceId: string; text: string; truePass: boolean }
interface Data {
  sourceIds: string[];
  prompt(sourceId: string): string;
  response(model: string, sourceId: string): Response;
  responses(): Response[];
}
interface Judge { kind: string; votesOf(responseId: string): Vote[] }
interface ConfigResult {
  pair: string;
  errorModel: string;
  runs: number;
  truth: { promote: number; block: number };
  decisions: { correct: number; falsePromotion: number; falseBlock: number; inconclusive: number };
  coverage: { passCount: { covered: number; of: number }; regressions: { covered: number; of: number } };
}

const replay = await import('../scripts/labeled-replay/replay.mjs') as {
  ERROR_MODELS: string[];
  policyFor(pair: object, rates: object, n: number, delta: number): { minPassRate: number; maxRegressions: number };
  truthOf(items: object[], thresholds: object): { decision: string; truePass: number; trueRegressions: number };
  wilsonUpper(successes: number, total: number): number;
  declaredRates(items: object[], votesOf: (id: string) => Vote[], upper: boolean): { falsePassRate: number; falseFailRate: number };
  pairItems(data: Data, pair: object): Array<{ responseId: string; candidatePass: boolean; baselinePass: boolean }>;
  corpusSources(design: object, pair: object, n: number, run: number, sourceIds: string[]): string[];
  oracleVotes(data: Data): Judge;
  recordedVotes(path: string): Promise<Judge & { header?: object }>;
  runBenchmark(options: { data: Data; design: object; judge: Judge; runs?: number; poolSize?: number }): Promise<ConfigResult[]>;
  interpret(configs: ConfigResult[]): { safetyClaimHolds: boolean; votesBoundReliable: boolean };
};
const record = await import('../scripts/labeled-replay/record.mjs') as {
  userMessage(design: object, prompt: string, response: string): string;
  buildRequests(options: { data: Data; design: object; model: string; pilot?: number }): Array<{ custom_id: string; params: { messages: Array<{ content: string }> } }>;
  voteFromResult(result: object): { vote: { pass: boolean; reason: string } | null; nullReason?: string };
};

/** 60 sources; model A passes 48 of them, model B 42, with 12 regressions from A to B. */
function population(): Data {
  const sourceIds = Array.from({ length: 60 }, (_, index) => `s${String(index).padStart(2, '0')}`);
  const passes: Record<string, (index: number) => boolean> = {
    A: (index) => index < 48,
    B: (index) => (index < 36) || (index >= 48 && index < 54),
  };
  const responses = new Map<string, Response>();
  let next = 0;
  for (const model of ['A', 'B']) {
    sourceIds.forEach((sourceId, index) => {
      responses.set(`${model}|${sourceId}`, {
        id: String(next++), model, sourceId, text: `${model} answer to ${sourceId}`, truePass: passes[model]!(index),
      });
    });
  }
  return {
    sourceIds,
    prompt: (sourceId) => `task for ${sourceId}`,
    response: (model, sourceId) => responses.get(`${model}|${sourceId}`)!,
    responses: () => [...responses.values()],
  };
}

const pair = { id: 'a-to-b', baseline: 'A', candidate: 'B', kind: 'downgrade', policy: 'regressions' };
const design = {
  benchmark: 'test/labeled-replay',
  pairs: [pair],
  corpusSizes: [20],
  runsPerPairAndSize: 2,
  deltas: [0],
  judge: {
    votesRecorded: 5,
    effort: 'medium',
    maxTokens: 1000,
    system: 'system',
    instructions: 'Decide.',
    userTemplate: '<task>\n{prompt}\n</task>\n<answer>\n{response}\n</answer>\n{instructions}',
    schema: { type: 'object' },
  },
};

const dirs: string[] = [];
afterAll(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

describe('labeled replay: policy and truth', () => {
  it('sets thresholds by the preregistered rule', () => {
    const rates = { candidatePassRate: 0.7, regressionShare: 0.2 };
    expect(replay.policyFor({ policy: 'pass_rate' }, rates, 100, 0.05)).toEqual({ minPassRate: 0.75, maxRegressions: 100 });
    expect(replay.policyFor({ policy: 'regressions' }, rates, 200, -0.05)).toEqual({ minPassRate: 0, maxRegressions: 30 });
  });

  it('applies the policy to true labels', () => {
    const items = [
      { baselinePass: true, candidatePass: true },
      { baselinePass: true, candidatePass: false },
      { baselinePass: false, candidatePass: false },
      { baselinePass: false, candidatePass: true },
    ];
    expect(replay.truthOf(items, { minPassRate: 0.5, maxRegressions: 1 }))
      .toEqual({ decision: 'promote', truePass: 2, trueRegressions: 1 });
    expect(replay.truthOf(items, { minPassRate: 0.5, maxRegressions: 0 }).decision).toBe('block');
  });

  it('computes the Wilson upper bound', () => {
    expect(replay.wilsonUpper(0, 100)).toBeCloseTo(0.037, 3);
    expect(replay.wilsonUpper(10, 100)).toBeCloseTo(0.1744, 3);
  });

  it('cross-fits declared rates from the first vote and caps them', () => {
    const items = [
      { responseId: 'p1', candidatePass: true },
      { responseId: 'p2', candidatePass: true },
      { responseId: 'f1', candidatePass: false },
      { responseId: 'f2', candidatePass: false },
      { responseId: 'n1', candidatePass: false },
    ];
    const votes: Record<string, Vote[]> = { p1: [false], p2: [true], f1: [true], f2: [true], n1: [null] };
    const point = replay.declaredRates(items, (id) => votes[id]!, false);
    expect(point).toEqual({ kind: 'declared', falsePassRate: 0.49, falseFailRate: 0.49 });
  });

  it('draws corpora deterministically, without replacement', () => {
    const data = population();
    const first = replay.corpusSources(design, pair, 20, 0, data.sourceIds);
    expect(first).toEqual(replay.corpusSources(design, pair, 20, 0, data.sourceIds));
    expect(new Set(first).size).toBe(20);
    expect(first).not.toEqual(replay.corpusSources(design, pair, 20, 1, data.sourceIds));
  });
});

describe('labeled replay: the real engine', () => {
  it('makes every decision correctly, with bounds that cover the truth, under a perfect judge', async () => {
    const data = population();
    const configs = await replay.runBenchmark({ data, design, judge: replay.oracleVotes(data), poolSize: 4 });
    expect(configs.map((entry) => entry.errorModel).sort()).toEqual([...replay.ERROR_MODELS].sort());
    for (const entry of configs) {
      expect(entry.runs).toBe(2);
      expect(entry.decisions.falsePromotion + entry.decisions.falseBlock).toBe(0);
      expect(entry.coverage.passCount.covered).toBe(entry.coverage.passCount.of);
      expect(entry.coverage.regressions.covered).toBe(entry.coverage.regressions.of);
    }
    expect(configs.find((entry) => entry.errorModel === 'none')!.decisions.correct).toBe(2);
    expect(replay.interpret(configs)).toMatchObject({ safetyClaimHolds: true, votesBoundReliable: true });
  });

  it('treats an unrecorded vote as missing evidence, never as a verdict', async () => {
    const data = population();
    const judge = { kind: 'all-null', votesOf: () => Array<Vote>(5).fill(null) };
    const configs = await replay.runBenchmark({ data, design, judge, poolSize: 4 });
    for (const entry of configs) {
      expect(entry.decisions.correct + entry.decisions.falsePromotion + entry.decisions.falseBlock).toBe(0);
      expect(entry.decisions.inconclusive).toBe(2);
    }
  });

  it('reads recorded verdicts with a header line', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dailies-labeled-replay-test-'));
    dirs.push(dir);
    const path = join(dir, 'verdicts.jsonl.gz');
    const lines = [
      { header: true, judgeModel: 'judge' },
      { responseId: '7', votes: [{ pass: true, reason: 'faithful' }, null, { pass: false, reason: 'adds a date' }, null, null] },
    ];
    await writeFile(path, gzipSync(lines.map((line) => JSON.stringify(line)).join('\n') + '\n'));
    const judge = await replay.recordedVotes(path);
    expect(judge.header).toEqual({ header: true, judgeModel: 'judge' });
    expect(judge.votesOf('7')).toEqual([true, null, false, null, null]);
    expect(() => judge.votesOf('8')).toThrow(/no recorded votes/);
  });
});

describe('labeled replay: recorder', () => {
  it('fills the template in one pass', () => {
    expect(record.userMessage(design, 'says {response}', 'answer'))
      .toBe('<task>\nsays {response}\n</task>\n<answer>\nanswer\n</answer>\nDecide.');
  });

  it('builds five votes per candidate response, and a pilot subset', () => {
    const data = population();
    const all = record.buildRequests({ data, design, model: 'judge' });
    expect(all).toHaveLength(60 * 5);
    expect(new Set(all.map((request) => request.custom_id)).size).toBe(300);
    expect(all.every((request) => /^r\d+-v[0-4]$/.test(request.custom_id))).toBe(true);
    expect(all[0]!.params.messages[0]!.content).toContain('B answer to');
    expect(record.buildRequests({ data, design, model: 'judge', pilot: 3 })).toHaveLength(15);
  });

  it('turns batch results into votes or nulls', () => {
    const message = (stop: string, text: string) => ({
      type: 'succeeded',
      message: { stop_reason: stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], usage: {} },
    });
    expect(record.voteFromResult(message('end_turn', '{"reason":"faithful","pass":true}')).vote)
      .toEqual({ pass: true, reason: 'faithful' });
    expect(record.voteFromResult(message('end_turn', '{"pass":"yes"}'))).toMatchObject({ vote: null, nullReason: 'unparseable' });
    expect(record.voteFromResult(message('max_tokens', ''))).toMatchObject({ vote: null, nullReason: 'max_tokens' });
    expect(record.voteFromResult(message('refusal', ''))).toMatchObject({ vote: null, nullReason: 'refusal' });
    expect(record.voteFromResult({ type: 'expired' })).toMatchObject({ vote: null, nullReason: 'expired' });
    expect(record.voteFromResult({ type: 'errored', error: { error: { type: 'overloaded_error' } } }))
      .toMatchObject({ vote: null, nullReason: 'errored:overloaded_error' });
  });
});
