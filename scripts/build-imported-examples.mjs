// Builds fixtures/examples/imported/: a six-case corpus, one result file per
// supported platform, and a single-format configuration for each (ADR-0006).
// The result files are authored from each platform's published package
// sources, not captured from runs:
//
// - promptfoo 0.127.0: an OutputFile whose results are an EvaluateSummaryV3.
//   A failed assertion sets `error` to its reason with failureReason 1, as the
//   evaluator's applyGradingResult does.
// - deepeval 4.3.7: a TestRun dumped by alias with nulls excluded.
// - braintrust 4.0.0: ExperimentEvent records as experiment.fetchedData()
//   returns them, a root span per case and a child LLM span that is not one.
//
// Called by scripts/build-examples.mjs; the test suite checks the committed
// files match.
import { createHash } from 'node:crypto';
import { parseSingleConfig } from '../dist/config.js';

const sha = (s) => `sha256:${createHash('sha256').update(s).digest('hex')}`;

/** The imported examples, keyed by path relative to fixtures/examples/. */
export function importedExampleFiles() {
  const items = [
    { id: 'refund-001', input: 'Can I return a sale item after 30 days?', baseline_label: 'pass' },
    { id: 'refund-002', input: 'My order arrived damaged. What should I do?', baseline_label: 'pass' },
    { id: 'refund-003', input: 'Do you refund the shipping cost?', baseline_label: 'fail' },
    { id: 'refund-004', input: 'How long does a refund take to arrive?', baseline_label: 'pass' },
    { id: 'refund-005', input: 'Can I exchange an item instead of getting a refund?', baseline_label: 'pass' },
    { id: 'refund-006', input: 'I lost my receipt. Can I still return the item?', baseline_label: 'fail' },
  ];
  const answers = {
    'refund-001': 'Sale items can be returned within 30 days of delivery; after that we can offer store credit only.',
    'refund-002': 'Sorry about that. Reply with a photo of the damage and we will send a replacement or a full refund.',
    'refund-003': 'Yes. When the return is our error, the original shipping cost is refunded with the item.',
    'refund-004': 'Refunds usually arrive within 10 business days.',
    'refund-005': 'Exchanges are not possible.',
    'refund-006': 'Yes. We can find the order from your email address or the card used to pay.',
  };
  // The candidate passes every case but refund-005: 5/6, one regression, two improvements.
  const passes = (id) => id !== 'refund-005';
  const jsonl = items.map((item) => JSON.stringify(item)).join('\n') + '\n';

  // promptfoo 0.127.0: OutputFile with an EvaluateSummaryV3. Two providers; the config selects one.
  const prompt = { raw: 'You are a support agent. Answer the customer: {{question}}', label: 'support-answer' };
  const providers = [
    { id: 'exec:python candidate.py', label: 'candidate' },
    { id: 'exec:python production.py', label: 'production' },
  ];
  const pfResults = [];
  providers.forEach((provider, providerIdx) => {
    items.forEach((item, testIdx) => {
      const pass = provider.label === 'candidate' ? passes(item.id) : item.baseline_label === 'pass';
      const output = provider.label === 'candidate' ? answers[item.id] : 'Please contact support.';
      const reason = pass ? 'All assertions passed' : 'Expected output to mention the exchange policy';
      const vars = { id: item.id, question: item.input };
      pfResults.push({
        promptIdx: providerIdx,
        testIdx,
        testCase: {
          vars,
          assert: [{ type: 'llm-rubric', value: 'Answers the question accurately and states the relevant policy' }],
          options: {},
          metadata: {},
        },
        promptId: 'a1c3e5f7',
        provider,
        prompt,
        vars,
        response: { output, tokenUsage: { total: 0, prompt: 0, completion: 0 } },
        error: pass ? null : reason,
        failureReason: pass ? 0 : 1,
        success: pass,
        score: pass ? 1 : 0,
        latencyMs: 412,
        gradingResult: {
          pass,
          score: pass ? 1 : 0,
          reason,
          namedScores: {},
          componentResults: [{ pass, score: pass ? 1 : 0, reason, assertion: { type: 'llm-rubric', value: 'Answers the question accurately and states the relevant policy' } }],
        },
        namedScores: {},
        cost: 0,
        metadata: {},
      });
    });
  });
  const successes = pfResults.filter((r) => r.success).length;
  const promptfoo = {
    evalId: 'eval-example-2026-12-06T10:00:00',
    results: {
      version: 3,
      timestamp: '2026-12-06T10:00:00.000Z',
      prompts: providers.map((provider) => ({ ...prompt, provider: provider.label })),
      results: pfResults,
      stats: { successes, failures: pfResults.length - successes, errors: 0, tokenUsage: { total: 0, prompt: 0, completion: 0 } },
    },
    config: { description: 'Refund answers' },
    shareableUrl: null,
    metadata: { promptfooVersion: '0.127.0', exportedAt: '2026-12-06T10:00:05.000Z' },
  };

  // deepeval 4.3.7: TestRun dumped by alias, nulls excluded.
  const metricName = 'Answer Relevancy';
  const scores = { 'refund-001': 0.92, 'refund-002': 0.88, 'refund-003': 0.81, 'refund-004': 0.77, 'refund-005': 0.41, 'refund-006': 0.86 };
  const deepeval = {
    testFile: 'test_refunds.py',
    testCases: items.map((item, order) => {
      const score = scores[item.id];
      const success = score >= 0.7;
      return {
        name: `test_case_${order}`,
        input: item.input,
        actualOutput: answers[item.id],
        flaky: false,
        success,
        metricsData: [{
          name: metricName,
          threshold: 0.7,
          success,
          score,
          reason: success ? 'The answer addresses the question directly.' : 'The answer does not address the alternative the customer asked about.',
          strictMode: false,
          flaky: false,
          evaluationModel: 'support-judge',
          evaluationCost: 0,
        }],
        runDuration: 1.4,
        evaluationCost: 0,
        order,
        metadata: { id: item.id },
      };
    }),
    conversationalTestCases: [],
    metricsScores: [{
      metric: metricName,
      scores: items.map((item) => scores[item.id]),
      passes: items.filter((item) => scores[item.id] >= 0.7).length,
      fails: items.filter((item) => scores[item.id] < 0.7).length,
      errors: 0,
    }],
    testPassed: items.filter((item) => scores[item.id] >= 0.7).length,
    testFailed: items.filter((item) => scores[item.id] < 0.7).length,
    runDuration: 8.4,
    evaluationCost: 0,
    official: false,
  };

  // braintrust 4.0.0: ExperimentEvent rows as experiment.fetchedData() returns them,
  // root spans with the scores, plus a child LLM span per case that is not a case.
  const factuality = { 'refund-001': 1, 'refund-002': 1, 'refund-003': 0.6, 'refund-004': 0.6, 'refund-005': 0, 'refund-006': 1 };
  const braintrust = items.flatMap((item, index) => {
    const root = `span-root-${index + 1}`;
    return [
      {
        id: `row-${index + 1}`,
        span_id: root,
        root_span_id: root,
        experiment_id: 'exp-example',
        _is_merge: false,
        created: '2026-12-06T10:00:00.000Z',
        is_root: true,
        span_parents: [],
        span_attributes: { name: 'eval', type: 'eval' },
        input: { question: item.input },
        output: answers[item.id],
        expected: null,
        error: null,
        tags: [],
        scores: { Factuality: factuality[item.id] },
        metadata: { caseId: item.id },
        metrics: { start: 1796542800, end: 1796542801 },
      },
      {
        id: `row-${index + 1}-llm`,
        span_id: `span-llm-${index + 1}`,
        root_span_id: root,
        experiment_id: 'exp-example',
        _is_merge: false,
        created: '2026-12-06T10:00:00.200Z',
        is_root: false,
        span_parents: [root],
        span_attributes: { name: 'Chat Completion', type: 'llm' },
        input: [{ role: 'user', content: item.input }],
        output: [{ role: 'assistant', content: answers[item.id] }],
        scores: null,
        metadata: {},
        metrics: { prompt_tokens: 0, completion_tokens: 0 },
      },
    ];
  });

  const files = new Map([['imported/cases.jsonl', Buffer.from(jsonl)]]);
  const digests = {};
  for (const [name, value] of Object.entries({
    'promptfoo-results.json': promptfoo,
    'deepeval-test-run.json': deepeval,
    'braintrust-experiment.json': braintrust,
  })) {
    const text = JSON.stringify(value, null, 2) + '\n';
    files.set(`imported/${name}`, Buffer.from(text));
    digests[name] = sha(text);
  }

  const base = () => ({
    contract: 'dailies/single-config/v1',
    schemaVersion: 1,
    inputs: { type: 'jsonl', path: 'cases.jsonl', digest: sha(jsonl) },
    scope: {
      id: 'imported-refund-example',
      kind: 'regression_corpus',
      expectedItems: items.length,
      collectionProcedure: 'Authored refund questions bundled with Dailies to demonstrate result imports.',
      population: 'The six refund questions in cases.jsonl.',
      timeWindow: { kind: 'not_applicable', reason: 'This static regression corpus is not sampled from a time window.' },
    },
    candidate: { type: 'imported' },
  });
  const tail = (name) => ({
    thresholds: { minPassRate: 0.75, maxRegressions: 1 },
    trustPolicy: {
      admissibleClasses: ['self_reported'],
      selfReportedOverride: {
        reason: 'Example only: the bundled result file was authored by hand to show the import path.',
      },
    },
    output: { dir: `dailies-out/${name}` },
  });
  const configs = {
    'promptfoo.config.json': {
      ...base(),
      judge: {
        type: 'imported',
        kind: 'promptfoo-results',
        path: 'promptfoo-results.json',
        digest: digests['promptfoo-results.json'],
        caseKey: 'vars.id',
        select: { provider: 'candidate', prompt: 'support-answer' },
        outcome: { kind: 'platform_pass' },
      },
      ...tail('promptfoo'),
    },
    'deepeval.config.json': {
      ...base(),
      judge: {
        type: 'imported',
        kind: 'deepeval-test-run',
        path: 'deepeval-test-run.json',
        digest: digests['deepeval-test-run.json'],
        caseKey: 'metadata.id',
        outcome: { kind: 'score_threshold', metric: metricName, minScore: 0.7 },
      },
      ...tail('deepeval'),
    },
    'braintrust.config.json': {
      ...base(),
      judge: {
        type: 'imported',
        kind: 'braintrust-experiment',
        path: 'braintrust-experiment.json',
        digest: digests['braintrust-experiment.json'],
        caseKey: 'metadata.caseId',
        outcome: { kind: 'score_threshold', metric: 'Factuality', minScore: 0.5 },
      },
      ...tail('braintrust'),
    },
  };
  for (const [name, value] of Object.entries(configs)) {
    parseSingleConfig(value);
    files.set(`imported/${name}`, Buffer.from(JSON.stringify(value, null, 2) + '\n'));
  }
  return files;
}
