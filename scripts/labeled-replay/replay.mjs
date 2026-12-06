// Labeled-replay benchmark (docs/labeled-replay-v1.md).
//
// Replays recorded judge votes on RAGTruth responses through the real
// single-format engine (runShadow from dist/), and scores every decision
// against the human annotations. Dailies-only evidence: it runs no other tool
// and supports no comparative claim.
//
//   node scripts/labeled-replay/replay.mjs --ragtruth <dir> --judge oracle
//   node scripts/labeled-replay/replay.mjs --ragtruth <dir> --judge synthetic
//   node scripts/labeled-replay/replay.mjs --ragtruth <dir> --verdicts <file.jsonl.gz> [--out <results.json>]
//
// Options: --runs <n> (fewer corpora, for a quick look), --pool <n> (parallel
// engine runs, default 8).
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { parseSingleConfig, runShadow } from '../../dist/index.js';
import { loadDesign, loadRagTruth } from './dataset.mjs';

const FIXED_TIME = new Date('2026-12-06T00:00:00.000Z');
const Z95 = 1.959963984540054;
const DECLARED_RATE_CAP = 0.49;
export const ERROR_MODELS = ['none', 'votes3', 'votes5', 'declared_point', 'declared_upper'];
const SAFE_MODELS = ['votes3', 'votes5', 'declared_upper'];

/** Uniform [0, 1) from a SHA-256 of the parts. */
export function u01(...parts) {
  return createHash('sha256').update(parts.join('\u0000')).digest().readUInt32BE(0) / 2 ** 32;
}

/** Run `run` of a pair and size: N sources drawn without replacement, in a fixed order. */
export function corpusSources(design, pair, n, run, sourceIds) {
  return [...sourceIds]
    .map((id) => ({ id, key: u01(design.benchmark, pair.id, n, run, id) }))
    .sort((a, b) => a.key - b.key || a.id.localeCompare(b.id))
    .slice(0, n)
    .map((entry) => entry.id)
    .sort();
}

/** One release item per source: the baseline's true label and the candidate's response. */
export function pairItems(data, pair, sourceIds = data.sourceIds) {
  return sourceIds.map((sourceId) => {
    const candidate = data.response(pair.candidate, sourceId);
    return {
      sourceId,
      baselinePass: data.response(pair.baseline, sourceId).truePass,
      candidatePass: candidate.truePass,
      responseId: candidate.id,
      output: candidate.text,
    };
  });
}

export function populationRates(items) {
  return {
    candidatePassRate: items.filter((item) => item.candidatePass).length / items.length,
    regressionShare: items.filter((item) => item.baselinePass && !item.candidatePass).length / items.length,
  };
}

/** The preregistered policy rule (design.policies). */
export function policyFor(pair, rates, n, delta) {
  if (pair.policy === 'pass_rate') {
    return { minPassRate: Number(Math.min(1, Math.max(0, rates.candidatePassRate + delta)).toFixed(3)), maxRegressions: n };
  }
  if (pair.policy === 'regressions') {
    return { minPassRate: 0, maxRegressions: Math.max(0, Math.round(n * (rates.regressionShare + delta))) };
  }
  throw new Error(`unknown policy ${pair.policy}`);
}

/** The policy applied to the true labels of a corpus. */
export function truthOf(items, thresholds) {
  const truePass = items.filter((item) => item.candidatePass).length;
  const trueRegressions = items.filter((item) => item.baselinePass && !item.candidatePass).length;
  const decision = truePass / items.length >= thresholds.minPassRate && trueRegressions <= thresholds.maxRegressions
    ? 'promote'
    : 'block';
  return { decision, truePass, trueRegressions };
}

export function wilsonUpper(successes, total, z = Z95) {
  if (total === 0) return 1;
  const p = successes / total;
  const z2 = z * z;
  return (p + z2 / (2 * total) + z * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total))) / (1 + z2 / total);
}

const cap = (rate) => Math.min(DECLARED_RATE_CAP, Number(rate.toFixed(6)));

/**
 * The first vote's error rates against truth on calibration items (the
 * sources outside a run's corpus). Null votes are left out.
 */
export function declaredRates(calibrationItems, votesOf, upper) {
  let truePass = 0;
  let truePassJudgedFail = 0;
  let trueFail = 0;
  let trueFailJudgedPass = 0;
  for (const item of calibrationItems) {
    const vote = votesOf(item.responseId)[0];
    if (vote === null || vote === undefined) continue;
    if (item.candidatePass) {
      truePass += 1;
      if (!vote) truePassJudgedFail += 1;
    } else {
      trueFail += 1;
      if (vote) trueFailJudgedPass += 1;
    }
  }
  const rate = (errors, total) => upper ? wilsonUpper(errors, total) : total === 0 ? 0.5 : errors / total;
  return {
    kind: 'declared',
    falsePassRate: cap(rate(trueFailJudgedPass, trueFail)),
    falseFailRate: cap(rate(truePassJudgedFail, truePass)),
  };
}

export function errorModelConfig(model, calibrationItems, votesOf) {
  switch (model) {
    case 'none': return { config: { kind: 'none' }, votesUsed: 1 };
    case 'votes3': return { config: { kind: 'votes', votesPerItem: 3 }, votesUsed: 3 };
    case 'votes5': return { config: { kind: 'votes', votesPerItem: 5 }, votesUsed: 5 };
    case 'declared_point': return { config: declaredRates(calibrationItems, votesOf, false), votesUsed: 1 };
    case 'declared_upper': return { config: declaredRates(calibrationItems, votesOf, true), votesUsed: 1 };
    default: throw new Error(`unknown error model ${model}`);
  }
}

/** Judge vote sources: each returns, per response id, five votes (true, false, or null). */
export function oracleVotes(data) {
  const truth = new Map(data.responses().map((entry) => [entry.id, entry.truePass]));
  return { kind: 'oracle', votesOf: (responseId) => Array(5).fill(truth.get(responseId)) };
}

/** Independent flips of the truth: the seeded gate's assumption, on real labels. */
export function syntheticVotes(data, flip = 0.1) {
  const truth = new Map(data.responses().map((entry) => [entry.id, entry.truePass]));
  return {
    kind: `synthetic(flip=${flip})`,
    votesOf: (responseId) => [0, 1, 2, 3, 4].map((k) =>
      u01('synthetic', responseId, k) < flip ? !truth.get(responseId) : truth.get(responseId)),
  };
}

export async function recordedVotes(path) {
  const bytes = await readFile(path);
  const text = (path.endsWith('.gz') ? gunzipSync(bytes) : bytes).toString('utf8');
  const lines = text.split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line));
  const header = lines[0]?.header === true ? lines.shift() : undefined;
  const votes = new Map(lines.map((line) => [line.responseId, line.votes.map((vote) => vote === null ? null : vote.pass)]));
  return {
    kind: 'recorded',
    header,
    digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    votesOf: (responseId) => {
      const entry = votes.get(responseId);
      if (entry === undefined) throw new Error(`no recorded votes for response ${responseId}`);
      return entry;
    },
  };
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return JSON.parse(body);
}

/** One local server for every run: /candidate/<key> returns the response, /judge/<key> the next vote. */
export function startMockServer() {
  const runs = new Map();
  const server = createServer(async (req, res) => {
    try {
      const [, role, key] = new URL(req.url, 'http://localhost').pathname.split('/');
      const run = runs.get(key);
      if (run === undefined) throw new Error(`unknown run ${key}`);
      const body = await readJson(req);
      if (role === 'candidate') {
        const item = run.items.get(body.prompt);
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ output: item.output }));
        return;
      }
      if (role === 'judge') {
        const item = run.items.get(body.input);
        const index = run.calls.get(body.input) ?? 0;
        run.calls.set(body.input, index + 1);
        run.judgeCalls += 1;
        if (index >= run.votesUsed) throw new Error(`vote ${index + 1} of ${run.votesUsed} requested for ${body.input}`);
        const vote = run.votesOf(item.responseId)[index];
        if (vote === null || vote === undefined) {
          res.writeHead(503).end('vote not recorded');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ score: vote ? 1 : 0, pass: vote }));
        return;
      }
      throw new Error(`unknown role ${role}`);
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  });
  return new Promise((resolveServer) => {
    server.listen(0, '127.0.0.1', () => resolveServer({ server, port: server.address().port, runs }));
  });
}

/** Run the real engine once on a corpus. */
export async function runEngine({ mock, key, items, thresholds, errorModel, votesUsed, votesOf, workDir }) {
  const dir = join(workDir, key);
  await mkdir(dir, { recursive: true });
  const bytes = items.map((item) => JSON.stringify({
    id: item.sourceId,
    input: item.sourceId,
    baseline_label: item.baselinePass ? 'pass' : 'fail',
  })).join('\n') + '\n';
  const inputsPath = join(dir, 'cases.jsonl');
  await writeFile(inputsPath, bytes, 'utf8');
  mock.runs.set(key, {
    items: new Map(items.map((item) => [item.sourceId, item])),
    calls: new Map(),
    judgeCalls: 0,
    votesUsed,
    votesOf,
  });
  try {
    const config = parseSingleConfig({
      contract: 'dailies/single-config/v1',
      schemaVersion: 1,
      inputs: { type: 'jsonl', path: inputsPath, digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}` },
      scope: {
        id: key,
        kind: 'regression_corpus',
        expectedItems: items.length,
        collectionProcedure: 'Sampled from the RAGTruth test split by the labeled-replay benchmark.',
        population: 'RAGTruth test prompts (question answering, data-to-text, summarization).',
        timeWindow: { kind: 'not_applicable', reason: 'Static benchmark corpus.' },
      },
      candidate: { type: 'http', url: `http://127.0.0.1:${mock.port}/candidate/${key}`, bodyTemplate: '{"prompt": {input}}' },
      judge: { type: 'http', url: `http://127.0.0.1:${mock.port}/judge/${key}` },
      thresholds,
      trustPolicy: {
        admissibleClasses: ['self_reported'],
        selfReportedOverride: { reason: 'Recorded judge votes replayed by the labeled-replay benchmark.' },
      },
      concurrency: 16,
      timeoutMs: 10_000,
      retry: { maxAttempts: 1 },
      errorModel,
      output: { dir: join(dir, 'out') },
    });
    const report = await runShadow(config, { now: () => FIXED_TIME });
    return { report, judgeCalls: mock.runs.get(key).judgeCalls };
  } finally {
    mock.runs.delete(key);
    await rm(dir, { recursive: true, force: true });
  }
}

export function scoreDecision(truth, decision) {
  if (decision === 'inconclusive') return 'inconclusive';
  if (decision === truth) return 'correct';
  return decision === 'promote' ? 'falsePromotion' : 'falseBlock';
}

const within = (bounds, value) => bounds.min <= value && value <= bounds.max;

async function pool(jobs, size) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, jobs.length) }, async () => {
    while (next < jobs.length) {
      const job = jobs[next];
      next += 1;
      await job();
    }
  }));
}

/** First-vote error rates, majority-of-five error, and vote splits, per candidate model. */
export function judgeQuality(data, design, votesOf) {
  const models = [...new Set(design.pairs.map((pair) => pair.candidate))].sort();
  return Object.fromEntries(models.map((model) => {
    const entries = data.sourceIds.map((sourceId) => data.response(model, sourceId));
    let truePass = 0;
    let falseFail = 0;
    let trueFail = 0;
    let falsePass = 0;
    let complete = 0;
    let split = 0;
    let majorityWrong = 0;
    let nullVotes = 0;
    for (const entry of entries) {
      const votes = votesOf(entry.id);
      nullVotes += votes.filter((vote) => vote === null).length;
      const first = votes[0];
      if (first !== null) {
        if (entry.truePass) {
          truePass += 1;
          if (!first) falseFail += 1;
        } else {
          trueFail += 1;
          if (first) falsePass += 1;
        }
      }
      if (votes.every((vote) => vote !== null)) {
        complete += 1;
        const passes = votes.filter(Boolean).length;
        if (passes !== 0 && passes !== votes.length) split += 1;
        if ((passes > votes.length / 2) !== entry.truePass) majorityWrong += 1;
      }
    }
    const ratio = (a, b) => b === 0 ? null : Number((a / b).toFixed(4));
    return [model, {
      responses: entries.length,
      nullVotes,
      firstVoteFalsePassRate: ratio(falsePass, trueFail),
      firstVoteFalseFailRate: ratio(falseFail, truePass),
      firstVoteAccuracy: ratio(truePass - falseFail + trueFail - falsePass, truePass + trueFail),
      majorityOf5ErrorRate: ratio(majorityWrong, complete),
      splitShare: ratio(split, complete),
    }];
  }));
}

/**
 * Every pair, size, run, delta, and error model of the design, through the
 * real engine. Returns one entry per pair, size, delta, and error model.
 */
export async function runBenchmark({ data, design, judge, runs = design.runsPerPairAndSize, poolSize = 8, progress }) {
  const mock = await startMockServer();
  const workDir = await mkdtemp(join(tmpdir(), 'dailies-labeled-replay-'));
  const results = new Map();
  const jobs = [];
  for (const pair of design.pairs) {
    const all = pairItems(data, pair);
    const rates = populationRates(all);
    for (const n of design.corpusSizes) {
      for (let run = 0; run < runs; run += 1) {
        const chosen = new Set(corpusSources(design, pair, n, run, data.sourceIds));
        const items = all.filter((item) => chosen.has(item.sourceId));
        const calibration = all.filter((item) => !chosen.has(item.sourceId));
        for (const errorModel of ERROR_MODELS) {
          const { config, votesUsed } = errorModelConfig(errorModel, calibration, judge.votesOf);
          for (const delta of design.deltas) {
            const thresholds = policyFor(pair, rates, n, delta);
            const truth = truthOf(items, thresholds);
            const id = `${pair.id}|${n}|${delta}|${errorModel}`;
            if (!results.has(id)) {
              results.set(id, {
                pair: pair.id, n, delta, errorModel, thresholds, runs: 0,
                truth: { promote: 0, block: 0 },
                decisions: { correct: 0, falsePromotion: 0, falseBlock: 0, inconclusive: 0 },
                coverage: { passCount: { covered: 0, of: 0 }, regressions: { covered: 0, of: 0 } },
                precedence: {},
                judgeCalls: 0,
                declared: errorModel.startsWith('declared') ? { falsePassRate: [], falseFailRate: [] } : undefined,
              });
            }
            const key = `${pair.id}.${n}.${run}.${delta}.${errorModel}`;
            jobs.push(async () => {
              const { report, judgeCalls } = await runEngine({
                mock, key, items, thresholds, errorModel: config, votesUsed, votesOf: judge.votesOf, workDir,
              });
              const entry = results.get(id);
              entry.runs += 1;
              entry.truth[truth.decision] += 1;
              entry.decisions[scoreDecision(truth.decision, report.decision)] += 1;
              const precedence = report.decisionBasis.precedence;
              entry.precedence[precedence] = (entry.precedence[precedence] ?? 0) + 1;
              entry.judgeCalls += judgeCalls;
              const bounds = report.decisionBasis.bounds;
              if (bounds !== null) {
                entry.coverage.passCount.of += 1;
                entry.coverage.regressions.of += 1;
                if (within(bounds.passCount, truth.truePass)) entry.coverage.passCount.covered += 1;
                if (within(bounds.regressions, truth.trueRegressions)) entry.coverage.regressions.covered += 1;
              }
              if (entry.declared !== undefined) {
                entry.declared.falsePassRate.push(config.falsePassRate);
                entry.declared.falseFailRate.push(config.falseFailRate);
              }
              progress?.();
            });
          }
        }
      }
    }
  }
  try {
    await pool(jobs, poolSize);
  } finally {
    mock.server.closeAllConnections();
    mock.server.close();
    await rm(workDir, { recursive: true, force: true });
  }
  return [...results.values()].map((entry) => {
    const { declared, ...rest } = entry;
    if (declared === undefined) return rest;
    const range = (values) => ({ min: Math.min(...values), max: Math.max(...values) });
    return { ...rest, declaredRates: { falsePassRate: range(declared.falsePassRate), falseFailRate: range(declared.falseFailRate) } };
  });
}

/** The preregistered interpretation checks (design.interpretation). */
export function interpret(configs) {
  const safe = configs.filter((entry) => SAFE_MODELS.includes(entry.errorModel));
  const falsePromotionsUnderSafeModels = safe.filter((entry) => entry.decisions.falsePromotion > 0)
    .map((entry) => ({ pair: entry.pair, n: entry.n, delta: entry.delta, errorModel: entry.errorModel, falsePromotions: entry.decisions.falsePromotion }));
  const votes = configs.filter((entry) => entry.errorModel === 'votes3' || entry.errorModel === 'votes5');
  const coverage = votes.map((entry) => ({
    pair: entry.pair, n: entry.n, delta: entry.delta, errorModel: entry.errorModel,
    passCount: entry.coverage.passCount.of === 0 ? null : entry.coverage.passCount.covered / entry.coverage.passCount.of,
  }));
  const minimum = Math.min(...coverage.filter((entry) => entry.passCount !== null).map((entry) => entry.passCount));
  return {
    safetyClaimHolds: falsePromotionsUnderSafeModels.length === 0,
    falsePromotionsUnderSafeModels,
    votesBoundReliable: Number.isFinite(minimum) && minimum >= 0.9,
    minimumVotesPassCountCoverage: Number.isFinite(minimum) ? Number(minimum.toFixed(4)) : null,
  };
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    if (!name.startsWith('--')) throw new Error(`unexpected argument ${name}`);
    args[name.slice(2)] = argv[index + 1];
    index += 1;
  }
  return args;
}

function printTable(configs) {
  const rows = [['pair', 'n', 'delta', 'model', 'truth P/B', 'correct', 'falseP', 'falseB', 'inconcl', 'cover pass', 'cover reg']];
  for (const entry of configs) {
    const c = entry.decisions;
    const pct = (part) => part.of === 0 ? '-' : `${(100 * part.covered / part.of).toFixed(0)}%`;
    rows.push([entry.pair, String(entry.n), String(entry.delta), entry.errorModel, `${entry.truth.promote}/${entry.truth.block}`,
      String(c.correct), String(c.falsePromotion), String(c.falseBlock), String(c.inconclusive),
      pct(entry.coverage.passCount), pct(entry.coverage.regressions)]);
  }
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  for (const row of rows) process.stderr.write(row.map((cell, column) => cell.padEnd(widths[column])).join('  ') + '\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.ragtruth === undefined) throw new Error('--ragtruth <dir> is required');
  const design = await loadDesign();
  const data = await loadRagTruth(resolve(args.ragtruth), design);
  let judge;
  if (args.verdicts !== undefined) judge = await recordedVotes(resolve(args.verdicts));
  else if (args.judge === 'oracle') judge = oracleVotes(data);
  else if (args.judge === 'synthetic') judge = syntheticVotes(data, Number(args.flip ?? 0.1));
  else throw new Error('give --verdicts <file>, --judge oracle, or --judge synthetic');
  const runs = args.runs === undefined ? design.runsPerPairAndSize : Number(args.runs);
  const total = design.pairs.length * design.corpusSizes.length * runs * ERROR_MODELS.length * design.deltas.length;
  let done = 0;
  const started = Date.now();
  const configs = await runBenchmark({
    data, design, judge, runs, poolSize: Number(args.pool ?? 8),
    progress: () => {
      done += 1;
      if (done % 500 === 0 || done === total) {
        process.stderr.write(`${done}/${total} engine runs (${((Date.now() - started) / 1000).toFixed(0)} s)\n`);
      }
    },
  });
  const quality = judgeQuality(data, design, judge.votesOf);
  const summary = interpret(configs);
  const result = {
    benchmark: design.benchmark,
    evidenceClass: design.evidenceClass,
    comparativeClaim: design.comparativeClaim,
    dataset: { commit: design.dataset.commit, files: design.dataset.files },
    judge: { kind: judge.kind, ...(judge.header === undefined ? {} : { recording: judge.header }), ...(judge.digest === undefined ? {} : { verdictsDigest: judge.digest }) },
    runsPerPairAndSize: runs,
    judgeQuality: quality,
    summary,
    configs,
  };
  printTable(configs);
  process.stderr.write(`judge quality: ${JSON.stringify(quality)}\n`);
  process.stderr.write(`summary: ${JSON.stringify(summary)}\n`);
  if (args.out !== undefined) await writeFile(resolve(args.out), JSON.stringify(result, null, 2) + '\n', 'utf8');
  else process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
