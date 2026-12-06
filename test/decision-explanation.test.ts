import { describe, expect, it } from 'vitest';
import {
  decideDecision,
  explainDecision,
  type Comparison,
  type DecisionRule,
  type Totals,
} from '../src/report.js';

function totals(overrides: Partial<Totals> = {}): Totals {
  const comparisonCounts: Record<Comparison, number> = {
    regression: 0,
    improvement: 0,
    stable_pass: 9,
    stable_fail: 1,
    unpaired: 0,
  };
  return {
    total: 10,
    passed: 9,
    failed: 1,
    abstained: 0,
    errored: 0,
    candidateErrored: 0,
    judgeErrored: 0,
    protocolErrored: 0,
    evaluated: 10,
    evaluationCoverage: 1,
    passRate: 0.9,
    regressions: 0,
    comparisonCounts,
    allErrored: false,
    ...overrides,
  };
}

const thresholds = { minPassRate: 0.9, maxRegressions: 0 };

describe('explainDecision', () => {
  const cases: Array<[string, Totals, boolean, DecisionRule, string, RegExp]> = [
    ['judge failure outranks every other rule', totals({ judgeErrored: 1, candidateErrored: 2, evaluated: 7, evaluationCoverage: 0.7 }), false,
      'evaluator_or_protocol_failure', 'inconclusive', /1 judge error and 0 protocol errors.*ADR-0005, row 1/],
    ['candidate execution failure blocks', totals({ candidateErrored: 1, errored: 1, evaluated: 9, evaluationCoverage: 0.9 }), true,
      'candidate_execution_failure', 'block', /1 of 10 candidate executions failed.*ADR-0005, row 2/],
    ['missing evaluation is inconclusive', totals({ evaluated: 8, evaluationCoverage: 0.8 }), true,
      'incomplete_evaluation', 'inconclusive', /only 8 of 10 items were evaluated/],
    ['inadmissible evidence is inconclusive', totals(), false,
      'evidence_not_admissible', 'inconclusive', /not admissible under the trust policy/],
    ['policy violation names each failed threshold', totals({ passed: 8, passRate: 0.8, regressions: 2 }), true,
      'policy_violation', 'block', /pass rate 80\.0% is below the minimum 90\.0%; 2 regressions \(maximum 0\)/],
    ['satisfied policy promotes', totals(), true,
      'policy_satisfied', 'promote', /satisfies the policy: pass rate 90\.0% \(minimum 90\.0%\), 0 regressions \(maximum 0\)/],
  ];

  for (const [name, input, admissible, rule, decision, reason] of cases) {
    it(name, () => {
      const explanation = explainDecision(input, thresholds, admissible);
      expect(explanation.rule).toBe(rule);
      expect(explanation.decision).toBe(decision);
      expect(explanation.reason).toMatch(reason);
      expect(decideDecision(input, thresholds, admissible)).toBe(decision);
    });
  }

  it('names only the threshold that failed', () => {
    const explanation = explainDecision(totals({ regressions: 1 }), thresholds, true);
    expect(explanation.reason).toContain('1 regression (maximum 0)');
    expect(explanation.reason).not.toContain('pass rate 90.0% is below');
  });
});
