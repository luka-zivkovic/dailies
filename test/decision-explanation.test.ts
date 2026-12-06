import { describe, expect, it } from 'vitest';
import {
  compareOutcome,
  decideDecision,
  explainDecision,
  majorityVerdict,
  type DecisionInputs,
  type DecisionRule,
  type ItemResult,
} from '../src/report.js';
import type { AttemptRecord } from '../src/retry.js';

const ok: AttemptRecord[] = [{ attempt: 1, outcome: 'success' }];

/** A judged item; `pass` false is a fail. Baselines pass unless stated. */
function judged(id: string, pass: boolean, baseline: 'pass' | 'fail' | undefined = 'pass'): ItemResult {
  const outcome = pass ? 'pass' : 'fail';
  const comparison = compareOutcome(baseline, outcome);
  return {
    id,
    input: id,
    ...(baseline === undefined ? {} : { baseline_label: baseline }),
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

type FailureKind = 'judge_timeout' | 'judge_401' | 'candidate_429' | 'candidate_exit' | 'candidate_protocol';

function failed(id: string, kind: FailureKind): ItemResult {
  const ledger = (errorKind: AttemptRecord['errorKind'], retryable: boolean, httpStatus?: number): AttemptRecord[] =>
    [{ attempt: 1, outcome: 'error', errorKind, ...(httpStatus === undefined ? {} : { httpStatus }), retryable }];
  const common = { id, input: id, baseline_label: 'pass' as const, outcome: 'error' as const, pass: false,
    comparison: 'unpaired' as const, regression: false, error: kind };
  switch (kind) {
    case 'judge_timeout':
      return { ...common, candidate_output: id, errorStage: 'judge', errorKind: 'timeout',
        attempts: { candidate: ok, judge: ledger('timeout', true) } };
    case 'judge_401':
      return { ...common, candidate_output: id, errorStage: 'judge', errorKind: 'http',
        attempts: { candidate: ok, judge: ledger('http', false, 401) } };
    case 'candidate_429':
      return { ...common, errorStage: 'candidate', errorKind: 'http', attempts: { candidate: ledger('http', true, 429) } };
    case 'candidate_exit':
      return { ...common, errorStage: 'candidate', errorKind: 'execution',
        attempts: { candidate: ledger('execution', false) } };
    case 'candidate_protocol':
      return { ...common, errorStage: 'candidate', errorKind: 'protocol',
        attempts: { candidate: ledger('protocol', false) } };
  }
}

/** Nine passes and one fail, all against passing baselines: 90% and 1 regression. */
function corpus(replacements: Record<number, ItemResult> = {}): ItemResult[] {
  return Array.from({ length: 10 }, (_, index) => replacements[index] ?? judged(`item-${index}`, index !== 9));
}

const thresholds = { minPassRate: 0.9, maxRegressions: 1 };

function inputs(items: ItemResult[], overrides: Partial<DecisionInputs> = {}): DecisionInputs {
  return {
    items,
    thresholds,
    trustAdmissible: true,
    errorModel: { kind: 'none' },
    availability: { candidate: 'missing_evidence' },
    ...overrides,
  };
}

describe('explainDecision', () => {
  const cases: Array<[string, DecisionInputs, DecisionRule, string, RegExp]> = [
    ['an integrity failure outranks every other rule',
      inputs(corpus({ 0: failed('item-0', 'judge_401'), 1: failed('item-1', 'candidate_exit') }), { trustAdmissible: false }),
      'evaluator_or_protocol_failure', 'inconclusive', /0 protocol failures and 1 judge failure.*ADR-0005, row 1/],
    ['a candidate protocol failure is an integrity failure',
      inputs(corpus({ 0: failed('item-0', 'candidate_protocol') })),
      'evaluator_or_protocol_failure', 'inconclusive', /1 protocol failure and 0 judge failures/],
    ['a candidate execution failure blocks',
      inputs(corpus({ 0: failed('item-0', 'candidate_exit'), 1: failed('item-1', 'judge_timeout') })),
      'candidate_execution_failure', 'block', /1 of 10 candidate executions failed.*ADR-0005, row 2/],
    ['a candidate availability failure blocks only as a declared product failure',
      inputs(corpus({ 0: failed('item-0', 'candidate_429') }), { availability: { candidate: 'product_failure' } }),
      'candidate_execution_failure', 'block', /1 of 10 candidate executions failed/],
    ['a missing item that could change the decision is inconclusive',
      inputs(corpus({ 0: failed('item-0', 'candidate_429') })),
      'incomplete_evaluation', 'inconclusive', /the 1 missing item could change the decision.*ADR-0012/],
    ['missing items above the declared cap are inconclusive',
      inputs(corpus({ 0: failed('item-0', 'judge_timeout') }),
        { thresholds: { minPassRate: 0.5, maxRegressions: 5 }, availability: { candidate: 'missing_evidence', maxMissingFraction: 0.05 } }),
      'incomplete_evaluation', 'inconclusive', /above the declared cap of 5\.0%/],
    ['inadmissible evidence is inconclusive',
      inputs(corpus(), { trustAdmissible: false }),
      'evidence_not_admissible', 'inconclusive', /not admissible under the trust policy/],
    ['a policy violation names each failed threshold',
      inputs(corpus({ 8: judged('item-8', false) }), { thresholds: { minPassRate: 0.9, maxRegressions: 0 } }),
      'policy_violation', 'block', /pass rate 80\.0% is below the minimum 90\.0%; 2 regressions \(maximum 0\)/],
    ['a satisfied policy promotes',
      inputs(corpus()),
      'policy_satisfied', 'promote', /satisfies the policy: pass rate 90\.0% \(minimum 90\.0%\), 1 regression \(maximum 1\)/],
    ['a missing item that cannot change the decision still promotes',
      inputs(corpus({ 0: failed('item-0', 'judge_timeout') }), { thresholds: { minPassRate: 0.8, maxRegressions: 2 } }),
      'policy_satisfied', 'promote', /worst case: true passes 8 to 9 of 10.*1 missing item counted both ways/],
  ];

  for (const [name, input, rule, decision, reason] of cases) {
    it(name, () => {
      const explanation = explainDecision(input);
      expect(explanation.rule).toBe(rule);
      expect(explanation.basis.precedence).toBe(rule);
      expect(explanation.decision).toBe(decision);
      expect(explanation.reason).toMatch(reason);
      expect(decideDecision(input)).toBe(decision);
    });
  }

  it('names only the threshold that failed', () => {
    const explanation = explainDecision(inputs(corpus(), { thresholds: { minPassRate: 0.9, maxRegressions: 0 } }));
    expect(explanation.reason).toContain('1 regression (maximum 0)');
    expect(explanation.reason).not.toContain('pass rate 90.0% is below');
  });

  it('orders a missing item rerun with the outcomes it can reach', () => {
    const explanation = explainDecision(inputs(corpus({ 0: failed('item-0', 'judge_timeout') })));
    expect(explanation.basis.missingItems).toEqual(['item-0']);
    expect(explanation.basis.bounds).toEqual({ passCount: { min: 8, max: 9 }, regressions: { min: 1, max: 2 } });
    expect(explanation.basis.workOrder).toEqual([
      { action: 'rerun_missing_items', itemIds: ['item-0'], reachable: ['promote', 'block'] },
    ]);
  });

  it('states the error-free assumption of the default model', () => {
    const explanation = explainDecision(inputs(corpus()));
    expect(explanation.basis.errorModel).toEqual({ kind: 'none' });
    expect(explanation.basis.availability).toEqual({ candidate: 'missing_evidence', maxMissingFraction: null });
  });
});

describe('error models (ADR-0011)', () => {
  /** 100 items, 92 passing, baselines matching the truth. */
  function large(passes: number): ItemResult[] {
    return Array.from({ length: 100 }, (_, index) => judged(`item-${index}`, index < passes, index < 92 ? 'pass' : 'fail'));
  }
  const policy = { minPassRate: 0.9, maxRegressions: 2 };

  it('leaves a declared-noise margin call inconclusive instead of blocking', () => {
    // 89 of 100 observed passes would block under the error-free model.
    const items = large(89);
    expect(decideDecision(inputs(items, { thresholds: policy }))).toBe('block');
    const explanation = explainDecision(inputs(items, {
      thresholds: policy,
      errorModel: { kind: 'declared', falsePassRate: 0.06, falseFailRate: 0.06 },
    }));
    expect(explanation.decision).toBe('inconclusive');
    expect(explanation.rule).toBe('insufficient_to_decide');
    expect(explanation.basis.errorModel).toEqual({
      kind: 'declared', falsePassRate: 0.06, falseFailRate: 0.06, trustClass: 'self_reported',
    });
    const [order] = explanation.basis.workOrder;
    expect(order).toMatchObject({ action: 'reduce_evaluator_error', reachable: ['block'] });
    expect(order?.action === 'reduce_evaluator_error' && order.maxErrorRate).toBeLessThan(0.06);
  });

  it('still blocks a clear failure under a declared error model', () => {
    const explanation = explainDecision(inputs(large(60), {
      thresholds: policy,
      errorModel: { kind: 'declared', falsePassRate: 0.06, falseFailRate: 0.06 },
    }));
    expect(explanation.decision).toBe('block');
    expect(explanation.reason).toMatch(/even in its best case/);
  });

  it('is inconclusive when the declared model contradicts the evidence', () => {
    const allPass = Array.from({ length: 2000 }, (_, index) => judged(`item-${index}`, true));
    const explanation = explainDecision(inputs(allPass, {
      thresholds: policy,
      errorModel: { kind: 'declared', falsePassRate: 0.1, falseFailRate: 0.1 },
    }));
    expect(explanation.decision).toBe('inconclusive');
    expect(explanation.basis.bounds).toBeNull();
    expect(explanation.reason).toMatch(/contradicts the evidence/);
  });

  it('estimates vote error from disagreement and decides on unanimous panels', () => {
    const votes = (passVotes: number) => Array.from({ length: 5 }, (_, index) => ({
      judge: { score: index < passVotes ? 1 : 0, pass: index < passVotes },
      attempts: ok,
    }));
    const items = Array.from({ length: 100 }, (_, index) => {
      const passVotes = index < 92 ? (index < 4 ? 4 : 5) : 0;
      const verdict = majorityVerdict(votes(passVotes).map((vote) => vote.judge));
      const base = judged(`item-${index}`, verdict.pass, index < 92 ? 'pass' : 'fail');
      const { judge: _ignored, ...rest } = base;
      return { ...rest, judge: verdict, attempts: { candidate: ok }, votes: votes(passVotes) };
    });
    const explanation = explainDecision(inputs(items, { thresholds: policy, errorModel: { kind: 'votes', votesPerItem: 5 } }));
    expect(explanation.basis.errorModel).toMatchObject({ kind: 'votes', votesPerItem: 5, votedItems: 100, splitItems: 4 });
    expect(explanation.decision).toBe('promote');
  });
});
