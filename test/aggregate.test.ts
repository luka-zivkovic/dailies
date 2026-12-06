import { describe, expect, it } from 'vitest';
import {
  aggregate,
  compareOutcome,
  decideExitCode,
  decideDecision,
  EXIT_BLOCK,
  EXIT_PROMOTE,
  EXIT_RUN_ERROR,
  type ItemResult,
  type Totals,
} from '../src/report.js';

function item(overrides: Partial<ItemResult> & { id: string }): ItemResult {
  const errored = overrides.error !== undefined;
  const outcome = errored ? 'error' : overrides.pass === false ? 'fail' : 'pass';
  const baselineLabel = overrides.baseline_label ?? (overrides.regression ? 'pass' : undefined);
  const errorStage = overrides.errorStage ?? (errored ? 'judge' : undefined);
  return {
    input: 'x',
    ...(baselineLabel === undefined ? {} : { baseline_label: baselineLabel }),
    outcome,
    ...(errored
      ? { errorStage: errorStage!, errorKind: 'unknown' as const }
      : {}),
    pass: true,
    comparison: compareOutcome(baselineLabel, outcome),
    regression: compareOutcome(baselineLabel, outcome) === 'regression',
    attempts: {
      candidate: [{ attempt: 1, outcome: errorStage === 'candidate' ? 'error' : 'success', ...(errorStage === 'candidate' ? { errorKind: 'unknown' as const, retryable: false } : {}) }],
      ...(errorStage === 'candidate'
        ? {}
        : { judge: [{ attempt: 1, outcome: errored ? 'error' as const : 'success' as const, ...(errored ? { errorKind: 'unknown' as const, retryable: false } : {}) }] }),
    },
    ...overrides,
  };
}

describe('aggregate', () => {
  it('computes totals, pass rate, regressions, and errored counts', () => {
    const items: ItemResult[] = [
      item({ id: 'a', pass: true }),
      item({ id: 'b', pass: true }),
      item({ id: 'c', pass: false, baseline_label: 'pass', baseline_output: 'y' }),
      item({
        id: 'd',
        pass: false,
        error: 'candidate failed after retry: boom',
        errorStage: 'candidate',
        errorKind: 'execution',
      }),
    ];
    const totals = aggregate(items);
    expect(totals).toEqual({
      total: 4,
      passed: 2,
      failed: 2,
      abstained: 0,
      errored: 1,
      candidateErrored: 1,
      judgeErrored: 0,
      protocolErrored: 0,
      evaluated: 3,
      evaluationCoverage: 0.75,
      passRate: 0.5,
      regressions: 1,
      comparisonCounts: {
        regression: 1,
        improvement: 0,
        stable_pass: 0,
        stable_fail: 0,
        unpaired: 3,
      },
      allErrored: false,
    });
  });

  it('errored items are counted as failures, never skipped', () => {
    const totals = aggregate([item({ id: 'a', pass: false, error: 'judge failed after retry' })]);
    expect(totals.total).toBe(1);
    expect(totals.failed).toBe(1);
    expect(totals.errored).toBe(1);
    expect(totals.candidateErrored).toBe(0);
    expect(totals.judgeErrored).toBe(1);
    expect(totals.evaluated).toBe(0);
    expect(totals.evaluationCoverage).toBe(0);
    expect(totals.passRate).toBe(0);
  });

  it('counts every explicit comparison category without inferring from baseline_output', () => {
    const totals = aggregate([
      item({ id: 'stable-pass', baseline_label: 'pass', pass: true }),
      item({ id: 'regression', baseline_label: 'pass', pass: false }),
      item({ id: 'improvement', baseline_label: 'fail', pass: true }),
      item({ id: 'stable-fail', baseline_label: 'fail', pass: false }),
      item({ id: 'unpaired', baseline_output: 'context-only', pass: false }),
    ]);
    expect(totals.comparisonCounts).toEqual({
      regression: 1,
      improvement: 1,
      stable_pass: 1,
      stable_fail: 1,
      unpaired: 1,
    });
    expect(totals.regressions).toBe(1);
  });
});

describe('aggregate allErrored', () => {
  it('is true when every item errored (systemic failure)', () => {
    const totals = aggregate([
      item({ id: 'a', pass: false, error: 'candidate failed after retry: down' }),
      item({ id: 'b', pass: false, error: 'candidate failed after retry: down' }),
    ]);
    expect(totals.allErrored).toBe(true);
  });

  it('is false when at least one item did not error', () => {
    const totals = aggregate([
      item({ id: 'a', pass: false, error: 'candidate failed after retry: down' }),
      item({ id: 'b', pass: true }),
    ]);
    expect(totals.allErrored).toBe(false);
  });

  it('counts an abstention as evaluated and not passing, shown separately (ADR-0009)', () => {
    const abstained = item({ id: 'b', pass: false, outcome: 'abstain', baseline_label: 'pass', comparison: 'regression', regression: true });
    const totals = aggregate([item({ id: 'a', pass: true }), abstained]);
    // Not passing compares as a fail: a regression against a passing baseline.
    expect(compareOutcome('pass', 'abstain')).toBe('regression');
    expect(compareOutcome('fail', 'abstain')).toBe('stable_fail');
    expect(compareOutcome(undefined, 'abstain')).toBe('unpaired');
    expect(totals).toMatchObject({
      total: 2,
      passed: 1,
      failed: 1,
      abstained: 1,
      errored: 0,
      evaluated: 2,
      evaluationCoverage: 1,
      passRate: 0.5,
      regressions: 1,
    });
  });

  it('is false for an empty item list', () => {
    expect(aggregate([]).allErrored).toBe(false);
  });
});

describe('decideExitCode', () => {
  const baseTotals: Totals = {
    total: 2,
    passed: 0,
    failed: 2,
    abstained: 0,
    errored: 2,
    candidateErrored: 0,
    judgeErrored: 2,
    protocolErrored: 0,
    evaluated: 0,
    evaluationCoverage: 0,
    passRate: 0,
    regressions: 0,
    comparisonCounts: {
      regression: 0,
      improvement: 0,
      stable_pass: 0,
      stable_fail: 0,
      unpaired: 2,
    },
    allErrored: true,
  };

  it('maps an inconclusive run to exit 2', () => {
    expect(decideExitCode({ decision: 'inconclusive', totals: baseTotals })).toBe(EXIT_RUN_ERROR);
  });

  it('maps a block with at least one non-errored item to exit 1', () => {
    expect(
      decideExitCode({
        decision: 'block',
        totals: {
          ...baseTotals,
          errored: 1,
          candidateErrored: 1,
          judgeErrored: 0,
          evaluated: 1,
          evaluationCoverage: 0.5,
          allErrored: false,
        },
      }),
    ).toBe(EXIT_BLOCK);
  });

  it('maps a promote to exit 0', () => {
    expect(
      decideExitCode({
        decision: 'promote',
        totals: {
          ...baseTotals,
          passed: 2,
          failed: 0,
          errored: 0,
          candidateErrored: 0,
          judgeErrored: 0,
          protocolErrored: 0,
          evaluated: 2,
          evaluationCoverage: 1,
          passRate: 1,
          allErrored: false,
        },
      }),
    ).toBe(EXIT_PROMOTE);
  });
});

describe('decideDecision thresholds with admissible trust', () => {
  const failedAttempt = (errorKind: 'timeout' | 'execution' | 'protocol' | 'unknown', retryable: boolean) =>
    [{ attempt: 1, outcome: 'error' as const, errorKind, retryable }];
  // 8 stable passes, 1 regression, 1 unpaired pass: 90% passing, 1 regression.
  const judged = (): ItemResult[] => [
    ...Array.from({ length: 8 }, (_, index) => item({ id: `stable-${index}`, baseline_label: 'pass' })),
    item({ id: 'regressed', baseline_label: 'pass', pass: false, regression: true }),
    item({ id: 'unpaired' }),
  ];
  const decide = (
    items: ItemResult[],
    thresholds: { minPassRate: number; maxRegressions: number },
    availability: { candidate: 'missing_evidence' | 'product_failure' } = { candidate: 'missing_evidence' },
  ) => decideDecision({ items, thresholds, trustAdmissible: true, errorModel: { kind: 'none' }, availability });
  const replaceLast = (replacement: ItemResult) => [...judged().slice(0, -1), replacement];

  it('promotes when pass rate and regressions are within thresholds', () => {
    expect(decide(judged(), { minPassRate: 0.9, maxRegressions: 1 })).toBe('promote');
  });

  it('blocks when pass rate is below the threshold', () => {
    expect(decide(judged(), { minPassRate: 0.95, maxRegressions: 5 })).toBe('block');
  });

  it('blocks when regressions exceed the threshold even if pass rate is fine', () => {
    expect(decide(judged(), { minPassRate: 0.5, maxRegressions: 0 })).toBe('block');
  });

  it('is inconclusive when a missing item could change the decision (ADR-0012)', () => {
    const missing = replaceLast(item({
      id: 'unpaired',
      error: 'judge timed out',
      errorKind: 'timeout',
      attempts: { candidate: [{ attempt: 1, outcome: 'success' }], judge: failedAttempt('timeout', true) },
    }));
    // 8 of 10 known passes: the missing item decides whether 90% is reached.
    expect(decide(missing, { minPassRate: 0.9, maxRegressions: 1 })).toBe('inconclusive');
  });

  it('decides despite a missing item that cannot change the decision (ADR-0012)', () => {
    const missing = replaceLast(item({
      id: 'unpaired',
      error: 'judge timed out',
      errorKind: 'timeout',
      attempts: { candidate: [{ attempt: 1, outcome: 'success' }], judge: failedAttempt('timeout', true) },
    }));
    expect(decide(missing, { minPassRate: 0.5, maxRegressions: 10 })).toBe('promote');
    expect(decide(missing, { minPassRate: 0.95, maxRegressions: 10 })).toBe('block');
  });

  it('keeps a judge failure that is not an availability gap inconclusive (ADR-0005, row 1)', () => {
    const broken = replaceLast(item({ id: 'unpaired', error: 'judge HTTP 401', errorKind: 'unknown' }));
    expect(decide(broken, { minPassRate: 0.5, maxRegressions: 10 })).toBe('inconclusive');
  });

  it('blocks when a required candidate execution fails', () => {
    const candidateFailure = replaceLast(item({
      id: 'unpaired',
      error: 'candidate exited 1',
      errorStage: 'candidate',
      errorKind: 'execution',
      attempts: { candidate: failedAttempt('execution', false) },
    }));
    expect(decide(candidateFailure, { minPassRate: 0.5, maxRegressions: 10 })).toBe('block');
  });

  it('attributes a candidate availability failure by policy (ADR-0012)', () => {
    const unavailable = replaceLast(item({
      id: 'unpaired',
      error: 'candidate timed out',
      errorStage: 'candidate',
      errorKind: 'timeout',
      attempts: { candidate: failedAttempt('timeout', true) },
    }));
    expect(decide(unavailable, { minPassRate: 0.5, maxRegressions: 10 })).toBe('promote');
    expect(decide(unavailable, { minPassRate: 0.5, maxRegressions: 10 }, { candidate: 'product_failure' }))
      .toBe('block');
  });

  it('is inconclusive on a candidate protocol error', () => {
    const protocolFailure = replaceLast(item({
      id: 'unpaired',
      error: 'candidate response broke the contract',
      errorStage: 'candidate',
      errorKind: 'protocol',
      attempts: { candidate: failedAttempt('protocol', false) },
    }));
    expect(decide(protocolFailure, { minPassRate: 0.5, maxRegressions: 10 })).toBe('inconclusive');
  });
});
