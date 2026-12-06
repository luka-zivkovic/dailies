// Seeded-truth decision-correctness gate (authored correctness only).
//
// Runs the real single-format release engine (runShadow from dist/) against
// local mock HTTP candidate and judge endpoints whose per-item truth, judge
// noise, and faults are seeded. Because truth is known, every decision is
// scored as correct, a false promotion, a false block, or inconclusive.
//
// The gate fails on any false promotion, on nondeterminism, on a failed
// ADR-0011 or ADR-0012 acceptance check, or when the measured counts differ
// from fixtures/decision-correctness/expected-v1.json, the pinned record of
// today's error rates that docs/decision-correctness-v1.md publishes. Rerun
// with --write-expected after an intended behavior change and update the doc
// in the same change.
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
  errorModel: undefined,
  availability: undefined,
  runs: 20,
};

const votes = (votesPerItem) => ({ kind: 'votes', votesPerItem });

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
  // ADR-0011: the same noise with a declared error model. Dailies runs the
  // votes; each vote flips independently with the stated probability.
  ...[[3, 0], [3, 0.03], [3, 0.06], [3, 0.1], [5, 0.06], [5, 0.1]].flatMap(([k, flip]) => [
    {
      id: `votes${k}-unchanged-f${flip}`,
      family: 'judge_noise_votes',
      description: `As noise-unchanged-f${flip}, with ${k} independent judge votes per item.`,
      n: 100, baselineFail: 8, regress: 0, judgeFlip: flip, errorModel: votes(k), truth: 'promote',
    },
    {
      id: `votes${k}-regressed-f${flip}`,
      family: 'judge_noise_votes',
      description: `As noise-regressed-f${flip}, with ${k} independent judge votes per item.`,
      n: 100, baselineFail: 8, regress: 6, judgeFlip: flip, errorModel: votes(k), truth: 'block',
    },
  ]),
  ...['unchanged', 'regressed'].map((kind) => ({
    id: `declared-${kind}-f0.03`,
    family: 'judge_noise_declared',
    description: `As noise-${kind}-f0.03, with the judge's 3% error rates declared (self_reported).`,
    n: 100, baselineFail: 8, regress: kind === 'regressed' ? 6 : 0, judgeFlip: 0.03,
    errorModel: { kind: 'declared', falsePassRate: 0.03, falseFailRate: 0.03 },
    truth: kind === 'regressed' ? 'block' : 'promote',
  })),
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
  {
    id: 'candidate-429-product-failure',
    family: 'candidate_availability',
    description: 'As candidate-429-default-retry, with availability.candidate product_failure (the opt-in attribution).',
    n: 100, baselineFail: 8, regress: 0, candidateTransient429: 0.1,
    availability: { candidate: 'product_failure' }, truth: 'promote',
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
        // With votes, every judge call is an independent vote; otherwise a
        // retried call repeats the item's verdict.
        const flipSeed = scenario.errorModel?.kind === 'votes' ? [attempt] : [];
        const pass = u01(scenarioId, run, id, 'judge-flip', ...flipSeed) < scenario.judgeFlip ? !correct : correct;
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

/** An item with no verdict because its final attempt was still retryable (ADR-0012). */
function unavailable(item, availability) {
  if (item.outcome !== 'error' || item.errorKind === 'protocol') return false;
  const ledger = item.errorStage === 'candidate' ? item.attempts.candidate : item.attempts.judge;
  const final = ledger?.at(-1);
  if (final?.outcome !== 'error' || final.retryable !== true) return false;
  return item.errorStage !== 'candidate' || (availability?.candidate ?? 'missing_evidence') === 'missing_evidence';
}

/**
 * Whether an `inconclusive` run's decision was already identified: every item
 * is judged or missing, the evidence is admissible, and counting every missing
 * item as passing and then as failing gives the same decision with the
 * verdicts taken as true. Computed here by plain counting, independently of
 * the engine, for runs without an error model; ADR-0012 requires the count to
 * be zero.
 */
function identifiedByBounds(report, scenario) {
  if (report.decision !== 'inconclusive' || scenario.errorModel !== undefined) return false;
  if (!(report.trust.status === 'complete' && report.trust.admissible)) return false;
  const missing = report.items.filter((item) => unavailable(item, scenario.availability));
  if (missing.length === 0) return false;
  if (report.items.some((item) => item.outcome === 'error' && !missing.includes(item))) return false;
  const decide = (missingPass) => {
    let passed = 0;
    let regressions = 0;
    for (const item of report.items) {
      const pass = missing.includes(item) ? missingPass : item.pass;
      if (pass) passed += 1;
      else if (item.baseline_label === 'pass') regressions += 1;
    }
    return passed / report.items.length >= report.thresholds.minPassRate &&
      regressions <= report.thresholds.maxRegressions ? 'promote' : 'block';
  };
  return decide(true) === decide(false);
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
    ...(scenario.errorModel === undefined ? {} : { errorModel: scenario.errorModel }),
    ...(scenario.availability === undefined ? {} : { availability: scenario.availability }),
    output: { dir: join(dir, 'out') },
  });
  const report = await runShadow(config, { now: () => FIXED_TIME });
  const { rule } = explainReportDecision(report);
  return {
    decision: report.decision,
    rule,
    identified: identifiedByBounds(report, scenario),
    workOrders: report.decisionBasis.workOrder.map((entry) =>
      entry.action === 'reduce_evaluator_error'
        ? `reduce_evaluator_error(votes=${entry.suggestedVotesPerItem ?? 'none'})`
        : entry.action),
    fingerprint: JSON.stringify([report.decision, report.totals, report.decisionBasis]),
  };
}

const sorted = (record) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));

/**
 * The acceptance tests of ADR-0011 and ADR-0012, checked on every run of the
 * gate. Each entry names the scenarios it covers and whether they all pass.
 */
function acceptanceChecks(scenarios) {
  const check = (id, rule, covered, holds) => ({
    id,
    rule,
    scenarios: covered.map((entry) => entry.id),
    passed: covered.length > 0 && covered.every(holds),
  });
  const noise = (entry) => Number(entry.id.split('-f').at(-1));
  return [
    check('no-false-promotions', 'ADR-0011, ADR-0012: zero false promotions in every scenario.',
      scenarios, (entry) => entry.counts.falsePromotion === 0),
    check('votes-false-blocks', 'ADR-0011: at most 5% false blocks in every judge-noise scenario up to 6% noise when a 3-vote model is declared.',
      scenarios.filter((entry) => entry.family === 'judge_noise_votes' && noise(entry) <= 0.06 && entry.errorModel.votesPerItem >= 3),
      (entry) => entry.counts.falseBlock <= 0.05 * entry.runs),
    check('candidate-429-default', 'ADR-0012: no false blocks in the candidate-429 scenarios under the default attribution.',
      scenarios.filter((entry) => entry.family === 'candidate_availability' && entry.availability === undefined),
      (entry) => entry.counts.falseBlock === 0),
    check('identified-runs-decide', 'ADR-0012: no inconclusive run that the gate marks as identified.',
      scenarios, (entry) => entry.counts.inconclusiveIdentifiedByBounds === 0),
  ];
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
      const workOrders = {};
      const fingerprints = [];
      for (let run = 0; run < scenario.runs; run += 1) {
        const result = await runOnce(scenario, run, port, workDir);
        counts[score(scenario.truth, result.decision)] += 1;
        if (result.identified) counts.inconclusiveIdentifiedByBounds += 1;
        rules[result.rule] = (rules[result.rule] ?? 0) + 1;
        for (const order of result.workOrders) workOrders[order] = (workOrders[order] ?? 0) + 1;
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
        ...(scenario.errorModel === undefined ? {} : { errorModel: scenario.errorModel }),
        ...(scenario.availability === undefined ? {} : { availability: scenario.availability }),
        counts,
        rules: sorted(rules),
        workOrders: sorted(workOrders),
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
  const acceptance = acceptanceChecks(scenarios);
  const summary = {
    scenarios: scenarios.length,
    runs: scenarios.reduce((sum, entry) => sum + entry.runs, 0),
    falsePromotions,
    falseBlocks: scenarios.reduce((sum, entry) => sum + entry.counts.falseBlock, 0),
    inconclusive: scenarios.reduce((sum, entry) => sum + entry.counts.inconclusive, 0),
    nondeterministicRepeats: nondeterministic,
    pinMismatches,
    acceptance,
    passed: falsePromotions === 0 && nondeterministic === 0 && pinMismatches.length === 0 &&
      acceptance.every((entry) => entry.passed),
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
  for (const entry of acceptance) {
    process.stderr.write(`acceptance ${entry.id}: ${entry.passed ? 'passed' : 'FAILED'} (${entry.scenarios.length} scenarios)\n`);
  }
  const { acceptance: _omitted, ...headline } = summary;
  process.stderr.write(`${summary.passed ? 'PASSED' : 'FAILED'}: ${JSON.stringify(headline)}\n`);
  process.stdout.write(JSON.stringify({ ...measured, summary }, null, 2) + '\n');
  process.exitCode = summary.passed ? 0 : 1;
}

await main();
