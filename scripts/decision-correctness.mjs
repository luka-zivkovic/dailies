// Seeded-truth decision-correctness gate (authored correctness only).
//
// Runs the real single-format release engine (runShadow from dist/) against
// local mock HTTP candidate and judge endpoints whose per-item truth, judge
// noise, and faults are seeded. Because truth is known, every decision is
// scored as correct, a false promotion, a false block, or inconclusive.
//
// The gate fails on any false promotion, on nondeterminism, or when the
// measured counts differ from fixtures/decision-correctness/expected-v1.json,
// the pinned record of today's error rates that docs/decision-correctness-v1.md
// publishes. Rerun with --write-expected after an intended behavior change and
// update the doc in the same change.
//
// This is internal correctness evidence. It is not independent, not
// competitor evidence, and supports no comparative claim.
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  explainDecision,
  explainReportDecision,
  parseSingleConfig,
  runShadow,
} from '../dist/index.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const EXPECTED_PATH = join(ROOT, 'fixtures', 'decision-correctness', 'expected-v1.json');
const GATE_ID = 'dailies/seeded-decision-correctness/v1';
const FIXED_TIME = new Date('2026-12-06T00:00:00.000Z');
const DETERMINISM_REPEATS = 3;

/** Uniform [0, 1) from a SHA-256 of the parts: stable across runs and machines. */
function u01(...parts) {
  return createHash('sha256').update(parts.join('\u0000')).digest().readUInt32BE(0) / 2 ** 32;
}

const itemId = (index) => `item-${String(index).padStart(3, '0')}`;

/**
 * N items. The first `baselineFail` of a fixed shuffle failed at baseline and
 * still fail; the next `regress` baseline-pass items are true regressions.
 */
function corpus(n, baselineFail, regress) {
  const order = [...Array(n).keys()].sort((a, b) => u01('corpus', n, a) - u01('corpus', n, b));
  const failed = new Set(order.slice(0, baselineFail));
  const regressed = new Set(order.slice(baselineFail, baselineFail + regress));
  return [...Array(n).keys()].map((index) => ({
    id: itemId(index),
    baselinePass: !failed.has(index),
    candidateCorrect: !failed.has(index) && !regressed.has(index),
  }));
}

const defaults = {
  judgeFlip: 0,
  judgeOutageIfWrong: 0,
  judgeOutageIfCorrect: 0,
  judgeTransient503: 0,
  candidateTransient429: 0,
  minPassRate: 0.9,
  maxRegressions: 2,
  maxAttempts: undefined,
  runs: 20,
};

/** Authored scenarios. `truth` is what a perfect decision on this exact corpus is. */
const SCENARIOS = [
  ...[0, 0.03, 0.06, 0.1].flatMap((flip) => [
    {
      id: `noise-unchanged-f${flip}`,
      family: 'judge_noise',
      description: `Unchanged candidate (true pass rate 92%), judge flips ${flip * 100}% of verdicts.`,
      n: 100, baselineFail: 8, regress: 0, judgeFlip: flip, truth: 'promote',
    },
    {
      id: `noise-regressed-f${flip}`,
      family: 'judge_noise',
      description: `Candidate with 6 true regressions (true pass rate 86%), judge flips ${flip * 100}% of verdicts.`,
      n: 100, baselineFail: 8, regress: 6, judgeFlip: flip, truth: 'block',
    },
  ]),
  {
    id: 'judge-outage-on-wrong-items',
    family: 'evaluator_outage',
    description: 'Regressed candidate (12 regressions); the judge is down for 70% of wrong items and 2% of correct ones, and flips 3%.',
    n: 100, baselineFail: 8, regress: 12, judgeFlip: 0.03, judgeOutageIfWrong: 0.7, judgeOutageIfCorrect: 0.02, truth: 'block',
  },
  {
    id: 'judge-transient-503',
    family: 'evaluator_outage',
    description: 'Unchanged candidate over 200 items; each judge attempt fails with HTTP 503 with probability 5%.',
    n: 200, baselineFail: 16, regress: 0, judgeTransient503: 0.05, minPassRate: 0.85, maxRegressions: 4, truth: 'promote',
  },
  {
    id: 'candidate-429-default-retry',
    family: 'candidate_availability',
    description: 'Unchanged candidate; each candidate attempt is rate-limited (HTTP 429, Retry-After: 0) with probability 10%; default retry.',
    n: 100, baselineFail: 8, regress: 0, candidateTransient429: 0.1, truth: 'promote',
  },
  {
    id: 'candidate-429-four-attempts',
    family: 'candidate_availability',
    description: 'As candidate-429-default-retry, with retry.maxAttempts 4.',
    n: 100, baselineFail: 8, regress: 0, candidateTransient429: 0.1, maxAttempts: 4, truth: 'promote',
  },
].map((scenario) => {
  const merged = { ...defaults, ...scenario };
  return { ...merged, items: corpus(merged.n, merged.baselineFail, merged.regress) };
});

const scenarioById = new Map(SCENARIOS.map((scenario) => [scenario.id, scenario]));

async function readJson(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return JSON.parse(body);
}

/** One server for every scenario and run: /candidate/<scenario>/<run> and /judge/<scenario>/<run>. */
function startMockServer() {
  const attempts = new Map();
  const nextAttempt = (key) => {
    const attempt = (attempts.get(key) ?? 0) + 1;
    attempts.set(key, attempt);
    return attempt;
  };
  const server = createServer(async (req, res) => {
    try {
      const [, role, scenarioId, run] = new URL(req.url, 'http://localhost').pathname.split('/');
      const scenario = scenarioById.get(scenarioId);
      if (scenario === undefined) throw new Error(`unknown scenario ${scenarioId}`);
      const body = await readJson(req);
      if (role === 'candidate') {
        const id = body.prompt;
        const attempt = nextAttempt(`candidate/${scenarioId}/${run}/${id}`);
        if (u01(scenarioId, run, id, 'candidate-429', attempt) < scenario.candidateTransient429) {
          res.writeHead(429, { 'retry-after': '0' }).end('rate limited');
          return;
        }
        const item = scenario.items.find((entry) => entry.id === id);
        res.writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ output: `${item.candidateCorrect ? 'correct' : 'wrong'}:${id}` }));
        return;
      }
      if (role === 'judge') {
        const id = body.input;
        const correct = body.candidate_output.startsWith('correct:');
        const attempt = nextAttempt(`judge/${scenarioId}/${run}/${id}`);
        const outage = correct ? scenario.judgeOutageIfCorrect : scenario.judgeOutageIfWrong;
        if (
          u01(scenarioId, run, id, 'judge-outage') < outage ||
          u01(scenarioId, run, id, 'judge-503', attempt) < scenario.judgeTransient503
        ) {
          res.writeHead(503).end('judge unavailable');
          return;
        }
        const pass = u01(scenarioId, run, id, 'judge-flip') < scenario.judgeFlip ? !correct : correct;
        res.writeHead(200, { 'content-type': 'application/json' })
          .end(JSON.stringify({ score: pass ? 1 : 0, pass }));
        return;
      }
      throw new Error(`unknown role ${role}`);
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, attempts }));
  });
}

/**
 * Whether the decision is already identified for an inconclusive run that is
 * only missing evaluated items: filling every missing item as passing and as
 * failing gives the same decision. Measures how often CURRENT precedence is
 * more conservative than the evidence requires.
 */
function identifiedByBounds(report) {
  const { rule } = explainReportDecision(report);
  if (rule !== 'evaluator_or_protocol_failure' && rule !== 'incomplete_evaluation') return false;
  if (report.totals.candidateErrored > 0 || report.totals.protocolErrored > 0) return false;
  const missing = report.items.filter((item) => item.outcome === 'error');
  const bound = (missingPass) => {
    const passed = report.totals.passed + (missingPass ? missing.length : 0);
    const regressions = report.totals.regressions +
      (missingPass ? 0 : missing.filter((item) => item.baseline_label === 'pass').length);
    return explainDecision({
      ...report.totals,
      passed,
      failed: report.totals.total - passed,
      errored: 0,
      judgeErrored: 0,
      evaluated: report.totals.total,
      evaluationCoverage: 1,
      passRate: passed / report.totals.total,
      regressions,
    }, report.thresholds, true).decision;
  };
  return bound(true) === bound(false);
}

async function runOnce(scenario, run, port, workDir) {
  const dir = join(workDir, scenario.id, String(run));
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const lines = scenario.items.map((item) => JSON.stringify({
    id: item.id,
    input: item.id,
    baseline_label: item.baselinePass ? 'pass' : 'fail',
  }));
  const bytes = lines.join('\n') + '\n';
  const inputsPath = join(dir, 'cases.jsonl');
  await writeFile(inputsPath, bytes, 'utf8');
  const config = parseSingleConfig({
    contract: 'dailies/single-config/v1',
    schemaVersion: 1,
    inputs: {
      type: 'jsonl',
      path: inputsPath,
      digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    },
    scope: {
      id: `${scenario.id}-corpus`,
      kind: 'regression_corpus',
      expectedItems: scenario.n,
      collectionProcedure: 'Authored seeded-truth corpus for the decision-correctness gate.',
      population: 'Synthetic items with known per-item truth.',
      timeWindow: { kind: 'not_applicable', reason: 'Synthetic corpus.' },
    },
    candidate: {
      type: 'http',
      url: `http://127.0.0.1:${port}/candidate/${scenario.id}/${run}`,
      bodyTemplate: '{"prompt": {input}}',
    },
    judge: { type: 'http', url: `http://127.0.0.1:${port}/judge/${scenario.id}/${run}` },
    thresholds: { minPassRate: scenario.minPassRate, maxRegressions: scenario.maxRegressions },
    trustPolicy: {
      admissibleClasses: ['self_reported'],
      selfReportedOverride: { reason: 'Seeded mock judge whose truth the gate controls.' },
    },
    concurrency: 8,
    timeoutMs: 5_000,
    ...(scenario.maxAttempts === undefined ? {} : { retry: { maxAttempts: scenario.maxAttempts } }),
    output: { dir: join(dir, 'out') },
  });
  const report = await runShadow(config, { now: () => FIXED_TIME });
  const { rule } = explainReportDecision(report);
  return {
    decision: report.decision,
    rule,
    identified: report.decision === 'inconclusive' && identifiedByBounds(report),
    fingerprint: JSON.stringify([report.decision, report.totals]),
  };
}

function score(truth, decision) {
  if (decision === 'inconclusive') return 'inconclusive';
  if (decision === truth) return 'correct';
  return decision === 'promote' ? 'falsePromotion' : 'falseBlock';
}

async function main() {
  const writeExpected = process.argv.includes('--write-expected');
  const { server, port, attempts } = await startMockServer();
  const workDir = await mkdtemp(join(tmpdir(), 'dailies-decision-correctness-'));
  const scenarios = [];
  let nondeterministic = 0;
  try {
    for (const scenario of SCENARIOS) {
      const counts = { correct: 0, falsePromotion: 0, falseBlock: 0, inconclusive: 0, inconclusiveIdentifiedByBounds: 0 };
      const rules = {};
      const fingerprints = [];
      for (let run = 0; run < scenario.runs; run += 1) {
        const result = await runOnce(scenario, run, port, workDir);
        counts[score(scenario.truth, result.decision)] += 1;
        if (result.identified) counts.inconclusiveIdentifiedByBounds += 1;
        rules[result.rule] = (rules[result.rule] ?? 0) + 1;
        fingerprints.push(result.fingerprint);
      }
      // Determinism: the same seeds must give the same decision and totals.
      for (let run = 0; run < Math.min(DETERMINISM_REPEATS, scenario.runs); run += 1) {
        for (const key of [...attempts.keys()]) {
          if (key.includes(`/${scenario.id}/${run}/`)) attempts.delete(key);
        }
        const repeat = await runOnce(scenario, run, port, workDir);
        if (repeat.fingerprint !== fingerprints[run]) nondeterministic += 1;
      }
      scenarios.push({
        id: scenario.id,
        family: scenario.family,
        description: scenario.description,
        truth: scenario.truth,
        items: scenario.n,
        runs: scenario.runs,
        counts,
        rules: Object.fromEntries(Object.entries(rules).sort(([a], [b]) => a.localeCompare(b))),
      });
    }
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(workDir, { recursive: true, force: true });
  }

  const measured = { gate: GATE_ID, evidenceClass: 'authored_correctness_only', comparativeClaim: 'forbidden', scenarios };
  const falsePromotions = scenarios.reduce((sum, entry) => sum + entry.counts.falsePromotion, 0);
  if (writeExpected) {
    await writeFile(EXPECTED_PATH, JSON.stringify(measured, null, 2) + '\n', 'utf8');
  }
  const expected = JSON.parse(await readFile(EXPECTED_PATH, 'utf8'));
  const pinMismatches = JSON.stringify(expected) === JSON.stringify(measured)
    ? []
    : scenarios
      .filter((entry) => JSON.stringify(entry) !== JSON.stringify(expected.scenarios?.find((pinned) => pinned.id === entry.id)))
      .map((entry) => entry.id);
  const summary = {
    scenarios: scenarios.length,
    runs: scenarios.reduce((sum, entry) => sum + entry.runs, 0),
    falsePromotions,
    falseBlocks: scenarios.reduce((sum, entry) => sum + entry.counts.falseBlock, 0),
    inconclusive: scenarios.reduce((sum, entry) => sum + entry.counts.inconclusive, 0),
    nondeterministicRepeats: nondeterministic,
    pinMismatches,
    passed: falsePromotions === 0 && nondeterministic === 0 && pinMismatches.length === 0,
  };

  process.stderr.write('Dailies seeded decision-correctness gate (authored correctness only; not competitor evidence)\n');
  process.stderr.write('scenario                         truth    correct  falsePromo  falseBlock  inconcl  (identified)\n');
  for (const entry of scenarios) {
    const c = entry.counts;
    process.stderr.write(
      `${entry.id.padEnd(32)} ${entry.truth.padEnd(8)} ${String(c.correct).padStart(7)}  ${String(c.falsePromotion).padStart(10)}  ` +
      `${String(c.falseBlock).padStart(10)}  ${String(c.inconclusive).padStart(7)}  (${c.inconclusiveIdentifiedByBounds})\n`,
    );
  }
  process.stderr.write(`${summary.passed ? 'PASSED' : 'FAILED'}: ${JSON.stringify(summary)}\n`);
  process.stdout.write(JSON.stringify({ ...measured, summary }, null, 2) + '\n');
  process.exitCode = summary.passed ? 0 : 1;
}

await main();
