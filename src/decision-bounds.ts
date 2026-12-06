/**
 * `dailies/error-bounds/v1`: decide a single criterion only when the outcome
 * holds for every true result consistent with the evidence (ADR-0011,
 * ADR-0012).
 *
 * The declared corpus is the population (ADR-0003), so nothing here samples
 * or extrapolates. Two things are unknown about the true results:
 *
 * - **Missing items.** An availability failure after the last retry leaves an
 *   item unmeasured. Its true result may be pass or fail, so it widens the
 *   bounds by one in each direction (ADR-0012).
 * - **Evaluator error.** Under a declared or vote-estimated error model, a
 *   verdict may be wrong. The true pass count among judged items is bounded by
 *   the counts whose expected verdicts are consistent with the observed ones
 *   at the rule's confidence level (ADR-0011). Under the `none` model the
 *   verdicts are taken as truth, which is the pre-ADR-0011 behavior, stated.
 *
 * The policy promotes only if its worst case passes, and blocks only if its
 * best case fails. Everything else is `inconclusive`, with a work order. The
 * bounds always contain the observed verdict counts, so an error model can
 * make a decision `inconclusive` but never reverse it.
 */

export const ERROR_BOUNDS_RULE = 'dailies/error-bounds/v1' as const;

/** Two-sided confidence of every interval this rule computes. */
export const ERROR_BOUNDS_CONFIDENCE = 0.95;

/** Standard normal quantile for the two-sided 95% interval. */
const Z = 1.959963984540054;

/** Absorbs floating-point noise at an interval's edge; far below one item. */
const EPSILON = 1e-9;

/** Largest vote panel a criterion may declare (ADR-0011 §2). */
export const MAX_VOTES_PER_ITEM = 5;

export type BoundsDecision = 'promote' | 'block' | 'inconclusive';

export interface CountBounds {
  min: number;
  max: number;
}

export interface Thresholds {
  minPassRate: number;
  maxRegressions: number;
}

/** The configured error model of a criterion. */
export type ErrorModelConfig =
  | { kind: 'none' }
  | { kind: 'declared'; falsePassRate: number; falseFailRate: number }
  | { kind: 'votes'; votesPerItem: number };

/** The error model as recorded in a report, with every derived quantity. */
export type ErrorModelRecord =
  | { kind: 'none' }
  | {
      kind: 'declared';
      falsePassRate: number;
      falseFailRate: number;
      /** Declared rates are the customer's assertion (ADR-0001). */
      trustClass: 'self_reported';
    }
  | {
      kind: 'votes';
      votesPerItem: number;
      /** Judged items whose votes all completed. */
      votedItems: number;
      /** Voted items whose votes were not unanimous. */
      splitItems: number;
      /** Upper bound on one vote's error rate, from vote disagreement. */
      voteErrorRateUpper: number;
      /** Upper bound on the majority verdict's error rate. Agreement is not calibration. */
      majorityErrorRateUpper: number;
    };

/** One item as the bounds rule sees it, after integrity and attribution. */
export interface BoundsItem {
  id: string;
  /** True when the item carries an explicit `baseline_label: "pass"`. */
  baselinePass: boolean;
  /** A judged verdict (an abstention counts as `fail`) or a missing item. */
  state: 'pass' | 'fail' | 'missing';
  /** Pass votes and total votes, under the votes model. */
  votes?: { pass: number; total: number };
}

export type WorkOrderEntry =
  | {
      action: 'rerun_missing_items';
      itemIds: string[];
      /** Decisions the rerun can produce, from all-pass to all-fail. */
      reachable: BoundsDecision[];
    }
  | {
      action: 'reduce_evaluator_error';
      /** Largest symmetric per-item evaluator error rate at which this evidence would decide. */
      maxErrorRate: number;
      /** Smallest vote panel projected to reach that rate, if any panel up to 5 does. */
      suggestedVotesPerItem: number | null;
      reachable: BoundsDecision[];
    };

export interface BoundsResult {
  decision: BoundsDecision;
  /** True when no true result is consistent with the observed verdicts under the model. */
  modelContradicted: boolean;
  bounds: { passCount: CountBounds; regressions: CountBounds } | null;
  errorModel: ErrorModelRecord;
  workOrder: WorkOrderEntry[];
}

/** Round up to six decimals so recorded rates are exactly the rates used. */
function ceil6(value: number): number {
  return Math.ceil(value * 1e6 - EPSILON) / 1e6;
}

function floor6(value: number): number {
  return Math.floor(value * 1e6 + EPSILON) / 1e6;
}

/**
 * The true-pass counts among `n` judged items consistent with
 * `observedPasses`, when a truly passing item is judged pass with probability
 * `1 - falseFailRate` and a truly failing one is judged fail with probability
 * `1 - falsePassRate`, errors independent. A count is consistent when the
 * observed passes lie within the 95% normal interval of the verdict count it
 * implies, with a continuity correction. Error-free rates give the observed
 * count exactly. Returns null when no count is consistent.
 */
export function consistentTruePasses(
  n: number,
  observedPasses: number,
  rates: { falsePassRate: number; falseFailRate: number },
): CountBounds | null {
  if (n === 0) return { min: 0, max: 0 };
  if (rates.falsePassRate === 0 && rates.falseFailRate === 0) {
    return { min: observedPasses, max: observedPasses };
  }
  const s = 1 - rates.falseFailRate;
  const t = 1 - rates.falsePassRate;
  let min = -1;
  let max = -1;
  for (let truePasses = 0; truePasses <= n; truePasses += 1) {
    const trueFails = n - truePasses;
    const mean = s * truePasses + (1 - t) * trueFails;
    const sd = Math.sqrt(truePasses * s * (1 - s) + trueFails * t * (1 - t));
    if (Math.abs(observedPasses - mean) <= Z * sd + 0.5 + EPSILON) {
      if (min < 0) min = truePasses;
      max = truePasses;
    }
  }
  return min < 0 ? null : { min, max };
}

function binomial(n: number, k: number): number {
  let result = 1;
  for (let i = 1; i <= k; i += 1) result = (result * (n - k + i)) / i;
  return result;
}

/** Probability that the majority of `k` independent votes is wrong. */
export function majorityErrorRate(k: number, voteErrorRate: number): number {
  let total = 0;
  for (let wrong = Math.floor(k / 2) + 1; wrong <= k; wrong += 1) {
    total += binomial(k, wrong) * voteErrorRate ** wrong * (1 - voteErrorRate) ** (k - wrong);
  }
  return total;
}

/** Probability that `k` independent votes are not unanimous. */
function splitProbability(k: number, voteErrorRate: number): number {
  return 1 - voteErrorRate ** k - (1 - voteErrorRate) ** k;
}

/** Upper end of the two-sided 95% Wilson interval for `successes` of `n`. */
function wilsonUpper(successes: number, n: number): number {
  const p = successes / n;
  const z2 = Z * Z;
  const centre = p + z2 / (2 * n);
  const margin = Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return Math.min(1, (centre + margin) / (1 + z2 / n));
}

/**
 * Upper bound on one vote's error rate, from the share of items whose `k`
 * votes disagreed. Independent votes that each err with rate f split with
 * probability 1 - f^k - (1-f)^k, which rises on [0, 0.5].
 */
export function voteErrorUpperBound(k: number, splitItems: number, votedItems: number): number {
  if (votedItems === 0) return 0.5;
  const upperSplit = wilsonUpper(splitItems, votedItems);
  if (upperSplit >= splitProbability(k, 0.5)) return 0.5;
  let lo = 0;
  let hi = 0.5;
  for (let iteration = 0; iteration < 64; iteration += 1) {
    const mid = (lo + hi) / 2;
    if (splitProbability(k, mid) < upperSplit) lo = mid;
    else hi = mid;
  }
  return ceil6(hi);
}

/** Resolve the configured model against the judged items. */
export function resolveErrorModel(model: ErrorModelConfig, items: BoundsItem[]): ErrorModelRecord {
  if (model.kind === 'none') return { kind: 'none' };
  if (model.kind === 'declared') {
    return {
      kind: 'declared',
      falsePassRate: model.falsePassRate,
      falseFailRate: model.falseFailRate,
      trustClass: 'self_reported',
    };
  }
  const voted = items.filter((item) => item.state !== 'missing' && item.votes !== undefined);
  const splitItems = voted.filter(
    (item) => item.votes!.pass !== 0 && item.votes!.pass !== item.votes!.total,
  ).length;
  const voteErrorRateUpper = voteErrorUpperBound(model.votesPerItem, splitItems, voted.length);
  return {
    kind: 'votes',
    votesPerItem: model.votesPerItem,
    votedItems: voted.length,
    splitItems,
    voteErrorRateUpper,
    majorityErrorRateUpper: Math.min(0.5, ceil6(majorityErrorRate(model.votesPerItem, voteErrorRateUpper))),
  };
}

/** Per-verdict error rates the model implies for judged items. */
function verdictRates(model: ErrorModelRecord): { falsePassRate: number; falseFailRate: number } {
  if (model.kind === 'none') return { falsePassRate: 0, falseFailRate: 0 };
  if (model.kind === 'declared') {
    return { falsePassRate: model.falsePassRate, falseFailRate: model.falseFailRate };
  }
  return { falsePassRate: model.majorityErrorRateUpper, falseFailRate: model.majorityErrorRateUpper };
}

function policyHolds(passCount: number, regressions: number, total: number, thresholds: Thresholds): boolean {
  const passRate = total === 0 ? 0 : passCount / total;
  return !(passRate < thresholds.minPassRate) && !(regressions > thresholds.maxRegressions);
}

function withObserved(bounds: CountBounds, observed: number): CountBounds {
  return { min: Math.min(bounds.min, observed), max: Math.max(bounds.max, observed) };
}

interface CoreBounds {
  decision: BoundsDecision;
  modelContradicted: boolean;
  bounds: { passCount: CountBounds; regressions: CountBounds } | null;
}

function computeBounds(
  items: BoundsItem[],
  thresholds: Thresholds,
  rates: { falsePassRate: number; falseFailRate: number },
): CoreBounds {
  const judged = items.filter((item) => item.state !== 'missing');
  const missing = items.length - judged.length;
  const observedPasses = judged.filter((item) => item.state === 'pass').length;
  const judgedBaseline = judged.filter((item) => item.baselinePass);
  const observedBaselinePasses = judgedBaseline.filter((item) => item.state === 'pass').length;
  const missingBaseline = items.filter((item) => item.state === 'missing' && item.baselinePass).length;

  const consistentPasses = consistentTruePasses(judged.length, observedPasses, rates);
  const consistentBaselinePasses = consistentTruePasses(judgedBaseline.length, observedBaselinePasses, rates);
  if (consistentPasses === null || consistentBaselinePasses === null) {
    return { decision: 'inconclusive', modelContradicted: true, bounds: null };
  }
  // The bounds always contain the observed count, so an error model can only
  // turn a decision into `inconclusive`, never reverse it: declaring larger
  // error rates cannot explain failures away into a promotion.
  const passes = withObserved(consistentPasses, observedPasses);
  const baselinePasses = withObserved(consistentBaselinePasses, observedBaselinePasses);
  const passCount = { min: passes.min, max: passes.max + missing };
  const regressions = {
    min: judgedBaseline.length - baselinePasses.max,
    max: judgedBaseline.length - baselinePasses.min + missingBaseline,
  };
  const total = items.length;
  let decision: BoundsDecision = 'inconclusive';
  if (policyHolds(passCount.min, regressions.max, total, thresholds)) decision = 'promote';
  else if (!policyHolds(passCount.max, regressions.min, total, thresholds)) decision = 'block';
  return { decision, modelContradicted: false, bounds: { passCount, regressions } };
}

/** Largest symmetric error rate (to 1e-6) at which the judged evidence alone decides. */
function maxDecidingErrorRate(items: BoundsItem[], thresholds: Thresholds, current: number): number {
  const decides = (rate: number) =>
    computeBounds(items, thresholds, { falsePassRate: rate, falseFailRate: rate }).decision !== 'inconclusive';
  if (decides(current)) return floor6(current);
  let lo = 0;
  let hi = current;
  for (let iteration = 0; iteration < 40; iteration += 1) {
    const mid = (lo + hi) / 2;
    if (decides(mid)) lo = mid;
    else hi = mid;
  }
  return floor6(lo);
}

function suggestVotes(model: ErrorModelRecord, maxErrorRate: number): number | null {
  const voteErrorRate = model.kind === 'votes'
    ? model.voteErrorRateUpper
    : model.kind === 'declared'
      ? Math.max(model.falsePassRate, model.falseFailRate)
      : 0;
  const start = model.kind === 'votes' ? model.votesPerItem + 2 : 3;
  for (let k = start; k <= MAX_VOTES_PER_ITEM; k += 2) {
    if (majorityErrorRate(k, voteErrorRate) <= maxErrorRate) return k;
  }
  return null;
}

/**
 * Apply `dailies/error-bounds/v1` to items that passed the integrity and
 * candidate-attribution rows. `items` holds every item of the declared corpus
 * in corpus order.
 */
export function decideWithinBounds(
  items: BoundsItem[],
  thresholds: Thresholds,
  model: ErrorModelConfig,
): BoundsResult {
  const errorModel = resolveErrorModel(model, items);
  const rates = verdictRates(errorModel);
  const core = computeBounds(items, thresholds, rates);
  const workOrder: WorkOrderEntry[] = [];
  if (core.decision === 'inconclusive') {
    const missing = items.filter((item) => item.state === 'missing');
    if (missing.length > 0) {
      // A rerun item is judged like the others, under the same error rates.
      const resolved = (state: 'pass' | 'fail') => computeBounds(
        items.map((item) => (item.state === 'missing' ? { ...item, state } : item)),
        thresholds,
        rates,
      ).decision;
      workOrder.push({
        action: 'rerun_missing_items',
        itemIds: missing.map((item) => item.id),
        reachable: uniqueDecisions([resolved('pass'), resolved('fail')]),
      });
    } else if (errorModel.kind !== 'none') {
      const current = Math.max(rates.falsePassRate, rates.falseFailRate);
      const maxErrorRate = maxDecidingErrorRate(items, thresholds, current);
      workOrder.push({
        action: 'reduce_evaluator_error',
        maxErrorRate,
        suggestedVotesPerItem: suggestVotes(errorModel, maxErrorRate),
        reachable: [computeBounds(items, thresholds, { falsePassRate: 0, falseFailRate: 0 }).decision],
      });
    }
  }
  return { ...core, errorModel, workOrder };
}

const DECISION_ORDER: BoundsDecision[] = ['promote', 'block', 'inconclusive'];

function uniqueDecisions(decisions: BoundsDecision[]): BoundsDecision[] {
  return DECISION_ORDER.filter((decision) => decisions.includes(decision));
}
