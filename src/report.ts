import { z } from 'zod';
import { rubristEvidenceOperationSchema } from './rubrist.js';
import { rubristReceiptSchema, verifyRubristReceipt } from './rubrist-receipt.js';
import {
  IMPORT_KINDS,
  importedOutcomeSchema,
  scopeConfigSchema,
  scopeKindSchema,
  timeWindowSchema,
  trustClassSchema,
  trustPolicySchema,
  type ScopeConfig,
  type TrustClass,
} from './config.js';
import { ERROR_KINDS, type ErrorKind } from './errors.js';
import { judgeResultSchema, type JudgeResult } from './judge.js';
import { attemptLedgerSchema } from './retry.js';
import {
  decideWithinBounds,
  ERROR_BOUNDS_CONFIDENCE,
  ERROR_BOUNDS_RULE,
  MAX_VOTES_PER_ITEM,
  resolveErrorModel,
  type BoundsItem,
  type ErrorModelConfig,
  type ErrorModelRecord,
  type WorkOrderEntry,
} from './decision-bounds.js';
import {
  suiteReportSchema,
  type SuiteReport,
} from './suite-report.js';
import { declaredContract, SINGLE_REPORT_CONTRACT, SUITE_REPORT_CONTRACT } from './contracts.js';
import { IMPORT_ADAPTERS, IMPORT_TRUST_DERIVATIONS } from './imported-results.js';

/**
 * An abstention is a Rubrist evaluator's completed outcome that neither passes
 * nor fails; it counts as not passing (ADR-0009).
 */
export const itemOutcomeSchema = z.enum(['pass', 'fail', 'abstain', 'error']);
export const comparisonSchema = z.enum([
  'regression',
  'improvement',
  'stable_pass',
  'stable_fail',
  'unpaired',
]);
export const errorStageSchema = z.enum(['candidate', 'judge']);
export const errorKindSchema = z.enum(ERROR_KINDS);

/**
 * An error measured nothing against the baseline, so it is unpaired. An
 * abstention counts as not passing (ADR-0009), so it compares as a fail: a
 * regression against a passing baseline.
 */
export function compareOutcome(
  baselineLabel: 'pass' | 'fail' | undefined,
  outcome: z.infer<typeof itemOutcomeSchema>,
): z.infer<typeof comparisonSchema> {
  if (baselineLabel === undefined || outcome === 'error') return 'unpaired';
  if (baselineLabel === 'pass') return outcome === 'pass' ? 'stable_pass' : 'regression';
  return outcome === 'pass' ? 'improvement' : 'stable_fail';
}

const itemResultFields = {
  id: z.string(),
  input: z.string(),
  baseline_label: z.enum(['pass', 'fail']).optional(),
  baseline_output: z.string().optional(),
  candidate_output: z.string().optional(),
  judge: judgeResultSchema.optional(),
  /** Set when the candidate or judge failed after retry; the item counts as a failure. */
  error: z.string().optional(),
  /** Machine-readable outcome. Errors mean the item was not fully evaluated. */
  outcome: itemOutcomeSchema,
  /** Stage that prevented the item from being fully evaluated. Present only for errors. */
  errorStage: errorStageSchema.optional(),
  /** Coarse machine-readable error classification. Present only for errors. */
  errorKind: errorKindSchema.optional(),
  pass: z.boolean(),
  /** Candidate quality relative to an explicit historical label. */
  comparison: comparisonSchema,
  /** Compatibility projection; true iff comparison is regression. */
  regression: z.boolean(),
  /**
   * Ordered, timestamp-free operation attempts for deterministic retry
   * auditing. An imported run has no candidate or judge ledger: Dailies made
   * no calls (ADR-0006).
   */
  attempts: z.object({
    candidate: attemptLedgerSchema.optional(),
    judge: attemptLedgerSchema.optional(),
  }).strict(),
  /**
   * Under the votes error model (ADR-0011), each completed vote in call order
   * with its own attempt ledger. A completed item has every vote and its
   * `judge` is their majority; a judge-error item keeps the votes completed
   * before the failed one, whose ledger is `attempts.judge`.
   */
  votes: z.array(z.object({
    judge: judgeResultSchema,
    attempts: attemptLedgerSchema,
  }).strict()).min(1).max(MAX_VOTES_PER_ITEM).optional(),
};

const itemResultBaseSchema = z.object(itemResultFields).strict();

function refineItemResult(
  item: z.infer<typeof itemResultBaseSchema>,
  ctx: z.RefinementCtx,
): void {
  const expectedComparison = compareOutcome(item.baseline_label, item.outcome);
  if (item.comparison !== expectedComparison) {
    ctx.addIssue({ code: 'custom', message: `comparison must be ${expectedComparison}` });
  }
  if (item.regression !== (item.comparison === 'regression')) {
    ctx.addIssue({ code: 'custom', message: 'regression must agree with comparison' });
  }
  const candidateFinal = item.attempts.candidate?.at(-1);
  const judgeFinal = item.attempts.judge?.at(-1);
  if (item.outcome === 'error') {
    if (item.error === undefined || item.errorStage === undefined || item.errorKind === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'errored items require error, errorStage, and errorKind',
      });
    }
    if (item.pass) {
      ctx.addIssue({ code: 'custom', message: 'errored items cannot pass' });
    }
    if (item.regression) {
      ctx.addIssue({ code: 'custom', message: 'unevaluated errors cannot be regressions' });
    }
    if (item.judge !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'errored items cannot carry a completed judge result' });
    }
    if (item.errorStage === 'candidate' && item.attempts.judge !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'candidate failures cannot have judge attempts' });
    }
    if (item.errorStage === 'candidate' && item.candidate_output !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'candidate failures cannot carry candidate_output' });
    }
    if (item.errorStage === 'candidate' && candidateFinal?.outcome !== 'error') {
      ctx.addIssue({ code: 'custom', message: 'candidate failure requires a final failed attempt' });
    }
    if (
      item.errorStage === 'candidate' &&
      candidateFinal?.errorKind !== item.errorKind
    ) {
      ctx.addIssue({ code: 'custom', message: 'candidate errorKind must match final attempt' });
    }
    if (item.errorStage === 'judge' && item.candidate_output === undefined) {
      ctx.addIssue({ code: 'custom', message: 'judge failures require candidate_output' });
    }
    if (item.errorStage === 'judge' && (
      (item.attempts.candidate !== undefined && candidateFinal?.outcome !== 'success') ||
      (judgeFinal !== undefined && judgeFinal.outcome !== 'error')
    )) {
      ctx.addIssue({ code: 'custom', message: 'judge failure requires candidate success and any judge ledger to end failed' });
    }
    if (
      item.errorStage === 'judge' &&
      judgeFinal !== undefined &&
      judgeFinal.errorKind !== item.errorKind
    ) {
      ctx.addIssue({ code: 'custom', message: 'judge errorKind must match final attempt' });
    }
    if (item.votes !== undefined && (item.errorStage !== 'judge' || item.attempts.judge === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'only a judge failure with its own ledger can keep completed votes' });
    }
    if (item.votes?.some((vote) => vote.attempts.at(-1)?.outcome !== 'success')) {
      ctx.addIssue({ code: 'custom', message: 'kept votes must have completed' });
    }
    return;
  }

  if (item.error !== undefined || item.errorStage !== undefined || item.errorKind !== undefined) {
    ctx.addIssue({ code: 'custom', message: 'completed items cannot carry error fields' });
  }
  if ((item.outcome === 'pass') !== item.pass) {
    ctx.addIssue({ code: 'custom', message: 'outcome and pass must agree' });
  }
  if (item.candidate_output === undefined || item.judge === undefined) {
    ctx.addIssue({ code: 'custom', message: 'completed items require candidate and judge output' });
  } else if (item.judge.pass !== item.pass) {
    ctx.addIssue({ code: 'custom', message: 'judge pass must agree with item outcome' });
  }
  if (
    (item.attempts.candidate !== undefined && candidateFinal?.outcome !== 'success') ||
    (judgeFinal !== undefined && judgeFinal.outcome !== 'success')
  ) {
    ctx.addIssue({ code: 'custom', message: 'completed items require candidate success and any judge ledger to end successful' });
  }
  if (item.votes !== undefined) {
    if (item.attempts.judge !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'voted items record attempts per vote, not in attempts.judge' });
    }
    if (item.votes.some((vote) => vote.attempts.at(-1)?.outcome !== 'success')) {
      ctx.addIssue({ code: 'custom', message: 'every vote of a completed item must have completed' });
    }
    if (JSON.stringify(item.judge) !== JSON.stringify(majorityVerdict(item.votes.map((vote) => vote.judge)))) {
      ctx.addIssue({ code: 'custom', message: 'a voted item\'s judge result must be the majority of its votes' });
    }
  }
}

/** The recorded verdict of a vote panel: the majority, with the pass share as its score. */
export function majorityVerdict(votes: JudgeResult[]): JudgeResult {
  const passVotes = votes.filter((vote) => vote.pass).length;
  return {
    score: passVotes / votes.length,
    pass: passVotes * 2 > votes.length,
    reason: `majority of ${votes.length} votes: ${passVotes} pass, ${votes.length - passVotes} fail`,
  };
}

/** Single-report item contract. Trust is attached only to completed evidence. */
export const itemResultSchema = itemResultBaseSchema.extend({
  trustClass: trustClassSchema.optional(),
}).strict().superRefine(refineItemResult);

const thresholdsSchema = z.object({
  minPassRate: z.number().min(0).max(1),
  maxRegressions: z.number().int().nonnegative(),
}).strict();

const totalsSchema = z.object({
  total: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  /** Items that did not pass: failures, abstentions, and errors. */
  failed: z.number().int().nonnegative(),
  /** Subset of `failed` where the Rubrist evaluator abstained, shown separately (ADR-0009). */
  abstained: z.number().int().nonnegative(),
  /** Subset of `failed` where the candidate or judge errored after retry. */
  errored: z.number().int().nonnegative(),
  /** Required candidate executions that failed before judging. */
  candidateErrored: z.number().int().nonnegative(),
  /** Judge executions that failed, leaving release evidence unknown. */
  judgeErrored: z.number().int().nonnegative(),
  /** Protocol errors at either stage; these indicate a broken evidence contract. */
  protocolErrored: z.number().int().nonnegative(),
  /** Items that received a completed judge result: pass, fail, or abstain. */
  evaluated: z.number().int().nonnegative(),
  /** Fraction of all items that received a completed judge result. */
  evaluationCoverage: z.number().min(0).max(1),
  passRate: z.number().min(0).max(1),
  regressions: z.number().int().nonnegative(),
  comparisonCounts: z.object({
    regression: z.number().int().nonnegative(),
    improvement: z.number().int().nonnegative(),
    stable_pass: z.number().int().nonnegative(),
    stable_fail: z.number().int().nonnegative(),
    unpaired: z.number().int().nonnegative(),
  }).strict(),
  /** True when every item errored. */
  allErrored: z.boolean(),
}).strict();

const rubristEvidenceSchema = z.object({
  provider: z.literal('rubrist'),
  /** Dailies-owned pinned judge identity, checked against any retained receipt. */
  skillVersionId: z.string().min(1),
  /** Eval run returned by the batch submit, independent of any retained receipt. */
  evalRunId: z.string().min(1).optional(),
  status: z.enum(['complete', 'incomplete', 'failed']),
  operations: z.array(rubristEvidenceOperationSchema).min(1).max(10_000),
  receipt: rubristReceiptSchema.optional(),
}).strict();

const commonReportFields = {
  judgeType: z.enum(['exact-match', 'http', 'rubrist']),
  startedAt: z.string(),
  finishedAt: z.string(),
  thresholds: thresholdsSchema,
  totals: totalsSchema,
  evidence: rubristEvidenceSchema.optional(),
};

type SingleCriterionReportCore = Pick<
  z.infer<typeof singleReportShapeSchema>,
  'judgeType' | 'thresholds' | 'totals' | 'evidence' | 'items'
>;

/** Totals, judge-evidence, and Rubrist-linkage rules of every single-criterion report. */
function refineSingleCriterionEvidence(report: SingleCriterionReportCore, ctx: z.RefinementCtx): void {
  const expectedTotals = aggregate(report.items);
  if (JSON.stringify(report.totals) !== JSON.stringify(expectedTotals)) {
    ctx.addIssue({
      code: 'custom',
      path: ['totals'],
      message: 'totals must exactly equal aggregate(items)',
    });
  }

  if (report.judgeType !== 'rubrist' && report.items.some((item) => item.outcome === 'abstain')) {
    ctx.addIssue({
      code: 'custom',
      path: ['items'],
      message: 'only a Rubrist evaluator can abstain',
    });
  }

  const evidence = report.evidence;
  const itemsNeedingJudgeEvidence = report.items.filter(
    (item) => item.outcome !== 'error' || item.errorStage === 'judge',
  );
  if (report.judgeType === 'rubrist') {
    if (report.items.some((item) => item.attempts.judge !== undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: ['items'],
        message: 'Rubrist items cannot fabricate per-item judge attempts; use evidence.operations',
      });
    }
  } else if (report.judgeType !== 'imported' && itemsNeedingJudgeEvidence.some(
    (item) => item.attempts.judge === undefined && (item.outcome === 'error' || item.votes === undefined),
  )) {
    ctx.addIssue({
      code: 'custom',
      path: ['items'],
      message: 'non-Rubrist completed and judge-error items require judge attempts',
    });
  }
  const submittedItems = report.items.filter(
    (item) => item.attempts.candidate?.at(-1)?.outcome === 'success',
  );
  if (report.judgeType !== 'rubrist') {
    if (evidence !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['evidence'],
        message: 'non-Rubrist reports cannot carry Rubrist evidence',
      });
    }
    return;
  }
  if (submittedItems.length > 0 && evidence === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['evidence'],
      message: 'Rubrist reports with submitted candidates require evidence audit',
    });
    return;
  }
  if (submittedItems.length === 0) {
    if (evidence !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['evidence'],
        message: 'all-candidate-failure Rubrist reports cannot carry provider operations',
      });
    }
    return;
  }
  if (evidence === undefined) return;
  const operationFailed = (operation: (typeof evidence.operations)[number]) =>
    operation.termination !== undefined ||
    operation.attempts.at(-1)?.outcome === 'error';
  const operationErrorKind = (operation: (typeof evidence.operations)[number]) =>
    operation.termination?.errorKind ?? operation.attempts.at(-1)?.errorKind;
  const phases = evidence.operations.map((operation) => operation.phase);
  if (phases[0] !== 'submit' || phases.filter((phase) => phase === 'submit').length !== 1) {
    ctx.addIssue({
      code: 'custom',
      path: ['evidence', 'operations'],
      message: 'Rubrist operations must start with exactly one submit',
    });
  }
  const firstReceipt = phases.indexOf('receipt');
  if (
    phases.some((phase, index) => (
      (index > 0 && phase === 'submit') ||
      (firstReceipt >= 0 && index > firstReceipt)
    )) ||
    phases.filter((phase) => phase === 'receipt').length > 1 ||
    (firstReceipt >= 0 && !phases.slice(1, firstReceipt).includes('poll'))
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['evidence', 'operations'],
      message: 'Rubrist operations must be submit, polls, then at most one receipt',
    });
  }
  const failedOperationIndex = evidence.operations.findIndex(operationFailed);
  if (failedOperationIndex >= 0 && failedOperationIndex !== evidence.operations.length - 1) {
    ctx.addIssue({
      code: 'custom',
      path: ['evidence', 'operations'],
      message: 'a failed Rubrist operation must terminate collection',
    });
  }
  const submitSucceeded = evidence.operations[0]?.attempts.at(-1)?.outcome === 'success';
  if (submitSucceeded !== (evidence.evalRunId !== undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['evidence', 'evalRunId'],
      message: 'evalRunId must exist exactly when batch submission succeeded',
    });
  }

  if (evidence.receipt === undefined) {
    if (evidence.status !== 'failed') {
      ctx.addIssue({
        code: 'custom',
        path: ['evidence', 'status'],
        message: 'receipt-less evidence must be failed',
      });
    }
    const finalEvidenceOperation = evidence.operations.at(-1);
    if (finalEvidenceOperation === undefined || !operationFailed(finalEvidenceOperation)) {
      ctx.addIssue({
        code: 'custom',
        path: ['evidence', 'operations'],
        message: 'receipt-less failed evidence must end in a failed operation',
      });
    }
    const expectedItemKind = finalEvidenceOperation !== undefined &&
      operationErrorKind(finalEvidenceOperation) === 'protocol'
      ? 'protocol'
      : 'incomplete';
    if (submittedItems.some(
      (item) =>
        item.outcome !== 'error' ||
        item.errorStage !== 'judge' ||
        item.errorKind !== expectedItemKind,
    )) {
      ctx.addIssue({
        code: 'custom',
        path: ['items'],
        message: 'failed Rubrist collection must match every submitted item judge error',
      });
    }
    return;
  }
  if (evidence.status !== evidence.receipt.status) {
    ctx.addIssue({
      code: 'custom',
      path: ['evidence', 'status'],
      message: 'evidence status must match retained receipt status',
    });
  }
  const receiptOperation = evidence.operations.at(-1);
  const pollOperations = evidence.operations.filter((operation) => operation.phase === 'poll');
  const lastPoll = pollOperations.at(-1);
  if (
    receiptOperation?.phase !== 'receipt' ||
    receiptOperation.status !== evidence.receipt.status ||
    lastPoll === undefined ||
    lastPoll.status !== evidence.receipt.run.status ||
    !['completed', 'failed', 'canceled'].includes(lastPoll.status ?? '')
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['evidence', 'operations'],
      message: 'retained receipt requires a matching final receipt operation',
    });
  }
  if (pollOperations.slice(0, -1).some(
    (operation) => operation.status !== 'pending' && operation.status !== 'running',
  )) {
    ctx.addIssue({
      code: 'custom',
      path: ['evidence', 'operations'],
      message: 'collection cannot poll again after a terminal eval-run status',
    });
  }

  const candidates = submittedItems.map((item) => ({
    id: item.id,
    input: item.input,
    output: item.candidate_output ?? '',
  }));
  if (submittedItems.some((item) => item.candidate_output === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: ['items'],
      message: 'Rubrist-submitted items require candidate_output',
    });
    return;
  }
  if (evidence.evalRunId === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['evidence', 'evalRunId'],
      message: 'retained receipt requires submitted evalRunId identity',
    });
    return;
  }
  try {
    const verification = verifyRubristReceipt(evidence.receipt, {
      evalRunId: evidence.evalRunId,
      skillVersionId: evidence.skillVersionId,
      candidates,
    });
    if (verification.status !== evidence.status) {
      ctx.addIssue({
        code: 'custom',
        path: ['evidence', 'status'],
        message: 'evidence status disagrees with receipt verification',
      });
    }
    if (verification.status === 'complete') {
      for (const item of submittedItems) {
        const outcome = verification.outcomes.get(item.id);
        if (
          outcome === undefined ||
          item.outcome !== outcome ||
          item.judge?.pass !== (outcome === 'pass')
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['items'],
            message: `report outcome does not match Rubrist receipt for ${item.id}`,
          });
        }
      }
    } else if (submittedItems.some(
      (item) =>
        item.outcome !== 'error' ||
        item.errorStage !== 'judge' ||
        item.errorKind !== 'incomplete',
    )) {
      ctx.addIssue({
        code: 'custom',
        path: ['items'],
        message: 'incomplete Rubrist receipt requires incomplete judge errors',
      });
    }
  } catch (error) {
    ctx.addIssue({
      code: 'custom',
      path: ['evidence', 'receipt'],
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export const reportTrustPolicySchema = z.object({
  admissibleClasses: z.array(trustClassSchema).min(1),
  selfReportedOverride: z.object({
    reason: z.string().min(1).refine((value) => value.trim().length > 0),
  }).strict().optional(),
}).strict().superRefine((policy, ctx) => {
  const parsed = trustPolicySchema.safeParse(policy);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ ...issue, path: issue.path });
    }
  }
});

export const reportScopeSchema = z.object({
  id: z.string().min(1).refine((value) => value.trim().length > 0),
  kind: scopeKindSchema,
  collectionProcedure: z.string().min(1).refine((value) => value.trim().length > 0),
  population: z.string().min(1).refine((value) => value.trim().length > 0),
  timeWindow: timeWindowSchema,
  inputArtifact: z.object({
    type: z.literal('jsonl'),
    /** Digest observed from the one byte snapshot that was parsed. */
    digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    /** Customer-declared digest retained separately so drift is detectable. */
    declaredDigest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    byteLength: z.number().int().nonnegative(),
    itemCount: z.number().int().positive(),
  }).strict(),
  coverage: z.object({
    expectedItems: z.number().int().positive(),
    observedItems: z.number().int().nonnegative(),
    evaluatedItems: z.number().int().nonnegative(),
  }).strict(),
  producerProvenance: z.object({
    datasetRevision: z.literal('not_provided'),
    exposure: z.literal('not_provided'),
    review: z.literal('not_provided'),
  }).strict(),
}).strict().superRefine((scope, ctx) => {
  const declared: ScopeConfig = {
    id: scope.id,
    kind: scope.kind,
    expectedItems: scope.coverage.expectedItems,
    collectionProcedure: scope.collectionProcedure,
    population: scope.population,
    timeWindow: scope.timeWindow,
  };
  const parsed = scopeConfigSchema.safeParse(declared);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      ctx.addIssue({ ...issue, path: issue.path });
    }
  }
});

const trustDerivationSchema = z.enum([
  'exact_match_v1',
  'rubrist_receipt_v1',
  'http_judge_v1',
  ...Object.values(IMPORT_TRUST_DERIVATIONS),
]);

type TrustDerivation = z.infer<typeof trustDerivationSchema>;

/**
 * What an imported run read (ADR-0006). Dailies attests only to these bytes;
 * the candidate ran inside the platform and its outputs are producer-asserted.
 */
export const importedEvidenceSchema = z.object({
  kind: z.enum(IMPORT_KINDS),
  adapter: z.enum(Object.values(IMPORT_ADAPTERS) as [string, ...string[]]),
  /** The result file as configured. */
  path: z.string().min(1),
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  byteLength: z.number().int().nonnegative(),
  caseKey: z.string().min(1),
  select: z.object({
    provider: z.string().min(1).optional(),
    prompt: z.string().min(1).optional(),
  }).strict().optional(),
  outcome: importedOutcomeSchema,
  /** Platform cases in the file after `select`; each maps to exactly one item. */
  casesInFile: z.number().int().nonnegative(),
  candidateExecution: z.literal('producer_asserted'),
}).strict();

export type ImportedEvidence = z.infer<typeof importedEvidenceSchema>;

const trustSummarySchema = z.discriminatedUnion('status', [z.object({
  status: z.literal('complete'),
  class: trustClassSchema,
  derivation: trustDerivationSchema,
  admissible: z.boolean(),
}).strict(), z.object({
  status: z.literal('unavailable'),
  derivation: trustDerivationSchema,
  admissible: z.literal(false),
  reason: z.literal('no_completed_evidence'),
}).strict()]);

const decisionSchema = z.enum(['promote', 'block', 'inconclusive']);
const countBoundsSchema = z.object({
  min: z.number().int().nonnegative(),
  max: z.number().int().nonnegative(),
}).strict();
const rateSchema = z.number().min(0).max(0.5);

export const decisionRuleSchema = z.enum([
  'evaluator_or_protocol_failure',
  'candidate_execution_failure',
  'incomplete_evaluation',
  'evidence_not_admissible',
  'insufficient_to_decide',
  'policy_violation',
  'policy_satisfied',
]);

/** How the decision was reached: precedence row, error model, availability, bounds, work order. */
export const decisionBasisSchema = z.object({
  boundsRule: z.literal(ERROR_BOUNDS_RULE),
  confidence: z.literal(ERROR_BOUNDS_CONFIDENCE),
  precedence: decisionRuleSchema,
  errorModel: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('none') }).strict(),
    z.object({
      kind: z.literal('declared'),
      falsePassRate: rateSchema,
      falseFailRate: rateSchema,
      trustClass: z.literal('self_reported'),
    }).strict(),
    z.object({
      kind: z.literal('votes'),
      votesPerItem: z.number().int().min(3).max(MAX_VOTES_PER_ITEM),
      votedItems: z.number().int().nonnegative(),
      splitItems: z.number().int().nonnegative(),
      voteErrorRateUpper: rateSchema,
      majorityErrorRateUpper: rateSchema,
    }).strict(),
  ]),
  availability: z.object({
    candidate: z.enum(['missing_evidence', 'product_failure']),
    maxMissingFraction: z.number().min(0).max(1).nullable(),
  }).strict(),
  /** Items whose evidence never arrived after the last retry, in corpus order. */
  missingItems: z.array(z.string()),
  /** Bounds on the declared corpus; null when an earlier precedence row decided. */
  bounds: z.object({
    passCount: countBoundsSchema,
    regressions: countBoundsSchema,
  }).strict().nullable(),
  workOrder: z.array(z.discriminatedUnion('action', [
    z.object({
      action: z.literal('rerun_missing_items'),
      itemIds: z.array(z.string()).min(1),
      reachable: z.array(decisionSchema).min(1),
    }).strict(),
    z.object({
      action: z.literal('reduce_evaluator_error'),
      maxErrorRate: rateSchema,
      suggestedVotesPerItem: z.number().int().min(3).max(MAX_VOTES_PER_ITEM).nullable(),
      reachable: z.array(decisionSchema).min(1),
    }).strict(),
  ])),
}).strict();

const singleReportShapeSchema = z.object({
  contract: z.literal(SINGLE_REPORT_CONTRACT),
  schemaVersion: z.literal(1),
  ...commonReportFields,
  judgeType: z.enum(['exact-match', 'http', 'rubrist', 'imported']),
  importedEvidence: importedEvidenceSchema.optional(),
  scope: reportScopeSchema,
  trustPolicy: reportTrustPolicySchema,
  trust: trustSummarySchema,
  decision: decisionSchema,
  decisionStatement: z.string().min(1),
  decisionBasis: decisionBasisSchema,
  items: z.array(itemResultSchema),
}).strict();

function expectedTrust(
  judgeType: 'exact-match' | 'http' | 'rubrist' | 'imported',
  imported: ImportedEvidence | undefined,
): {
  class: TrustClass;
  derivation: TrustDerivation;
} {
  if (judgeType === 'imported') {
    // Never upgraded by Dailies' own digest of the file (ADR-0001, ADR-0006).
    return {
      class: 'self_reported',
      derivation: imported === undefined ? 'http_judge_v1' : IMPORT_TRUST_DERIVATIONS[imported.kind],
    };
  }
  if (judgeType === 'exact-match') {
    return { class: 'deterministic', derivation: 'exact_match_v1' };
  }
  if (judgeType === 'rubrist') {
    return { class: 'verified', derivation: 'rubrist_receipt_v1' };
  }
  return { class: 'self_reported', derivation: 'http_judge_v1' };
}

/** The rules of an imported run (ADR-0006), and that only an imported run has its record. */
function refineImportedEvidence(
  report: z.infer<typeof singleReportShapeSchema>,
  ctx: z.RefinementCtx,
): void {
  const imported = report.importedEvidence;
  if (report.judgeType !== 'imported') {
    if (imported !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['importedEvidence'], message: 'only an imported run records imported evidence' });
    }
    report.items.forEach((item, index) => {
      if (item.attempts.candidate === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'attempts', 'candidate'],
          message: 'a run that executed the candidate records its attempt ledger',
        });
      }
    });
    return;
  }
  if (imported === undefined) {
    ctx.addIssue({ code: 'custom', path: ['importedEvidence'], message: 'an imported run must record what it imported' });
    return;
  }
  if (imported.adapter !== IMPORT_ADAPTERS[imported.kind]) {
    ctx.addIssue({ code: 'custom', path: ['importedEvidence', 'adapter'], message: `${imported.kind} is read by ${IMPORT_ADAPTERS[imported.kind]}` });
  }
  if (imported.casesInFile !== report.items.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['importedEvidence', 'casesInFile'],
      message: 'every imported case maps to exactly one declared item',
    });
  }
  const { outcome } = imported;
  report.items.forEach((item, index) => {
    const path = ['items', index];
    if (item.attempts.candidate !== undefined || item.attempts.judge !== undefined || item.votes !== undefined) {
      ctx.addIssue({ code: 'custom', path, message: 'an imported item cannot carry attempt ledgers or votes Dailies never made' });
    }
    if (item.outcome === 'error') {
      if (item.errorStage !== 'judge' || item.errorKind !== 'incomplete') {
        ctx.addIssue({ code: 'custom', path, message: 'a platform-reported error is recorded as an incomplete judge-stage error' });
      }
      return;
    }
    if (item.outcome === 'abstain') return;
    if (
      outcome.kind === 'score_threshold' &&
      item.judge !== undefined &&
      item.judge.pass !== (item.judge.score >= outcome.minScore)
    ) {
      ctx.addIssue({ code: 'custom', path, message: `an imported verdict must apply minScore ${outcome.minScore} to the score` });
    }
  });
}

export const singleReportSchema = singleReportShapeSchema.superRefine((report, ctx) => {
  refineSingleCriterionEvidence(report, ctx);

  const expected = expectedTrust(report.judgeType, report.importedEvidence);
  refineImportedEvidence(report, ctx);
  const hasCompletedEvidence = report.totals.evaluated > 0;
  if (report.trust.derivation !== expected.derivation) {
    ctx.addIssue({
      code: 'custom',
      path: ['trust'],
      message: `trust path must be derived as ${expected.derivation}`,
    });
  }
  const policyAdmissible = report.trustPolicy.admissibleClasses.includes(expected.class);
  if (hasCompletedEvidence) {
    if (
      report.trust.status !== 'complete' ||
      report.trust.class !== expected.class ||
      report.trust.admissible !== policyAdmissible
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['trust'],
        message: `completed evidence trust must be ${expected.class} with admissibility ${policyAdmissible}`,
      });
    }
  } else if (
    report.trust.status !== 'unavailable' ||
    report.trust.admissible !== false ||
    report.trust.reason !== 'no_completed_evidence'
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['trust'],
      message: 'a report with no completed evidence must retain unavailable trust',
    });
  }

  for (const [index, item] of report.items.entries()) {
    const expectedItemTrust = item.outcome === 'error' ? undefined : expected.class;
    if (item.trustClass !== expectedItemTrust) {
      ctx.addIssue({
        code: 'custom',
        path: ['items', index, 'trustClass'],
        message: item.outcome === 'error'
          ? 'errored items cannot carry a trust class'
          : `completed items require ${expected.class} trust`,
      });
    }
  }

  if (report.judgeType === 'exact-match') {
    for (const [index, item] of report.items.entries()) {
      if (item.outcome === 'error') {
        if (item.errorStage === 'judge') {
          ctx.addIssue({
            code: 'custom',
            path: ['items', index],
            message: 'exact_match_v1 cannot produce a judge-stage error',
          });
        }
        continue;
      }
      const expectedPass =
        item.baseline_output !== undefined &&
        item.candidate_output === item.baseline_output;
      const expectedReason = expectedPass
        ? undefined
        : 'candidate output does not exactly match baseline output';
      if (
        item.baseline_output === undefined ||
        item.pass !== expectedPass ||
        item.outcome !== (expectedPass ? 'pass' : 'fail') ||
        item.judge?.pass !== expectedPass ||
        item.judge?.score !== (expectedPass ? 1 : 0) ||
        item.judge?.reason !== expectedReason ||
        JSON.stringify(item.attempts.judge) !==
          JSON.stringify([{ attempt: 1, outcome: 'success' }])
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index],
          message: 'item must exactly reproduce exact_match_v1 from candidate and baseline output',
        });
      }
    }
  }

  const { inputArtifact, coverage } = report.scope;
  if (inputArtifact.digest !== inputArtifact.declaredDigest) {
    ctx.addIssue({
      code: 'custom',
      path: ['scope', 'inputArtifact'],
      message: 'observed input digest must match the declared digest',
    });
  }
  if (
    coverage.expectedItems !== coverage.observedItems ||
    coverage.observedItems !== inputArtifact.itemCount ||
    inputArtifact.itemCount !== report.items.length ||
    report.items.length !== report.totals.total
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['scope', 'coverage'],
      message: 'expected, observed, artifact, item, and total counts must agree',
    });
  }
  if (coverage.evaluatedItems !== report.totals.evaluated) {
    ctx.addIssue({
      code: 'custom',
      path: ['scope', 'coverage', 'evaluatedItems'],
      message: 'evaluated coverage must equal totals.evaluated',
    });
  }

  const basis = report.decisionBasis;
  const votesPerItem = basis.errorModel.kind === 'votes' ? basis.errorModel.votesPerItem : undefined;
  for (const [index, item] of report.items.entries()) {
    const votes = item.votes?.length;
    const wrongShape = votesPerItem === undefined
      ? votes !== undefined
      : item.outcome === 'error'
        ? votes !== undefined && (item.errorStage !== 'judge' || votes >= votesPerItem)
        : votes !== votesPerItem;
    if (wrongShape) {
      ctx.addIssue({
        code: 'custom',
        path: ['items', index, 'votes'],
        message: votesPerItem === undefined
          ? 'votes require the votes error model'
          : `a completed item needs exactly ${votesPerItem} votes and a failed one fewer`,
      });
    }
  }
  const explanation = explainDecision({
    items: report.items,
    thresholds: report.thresholds,
    trustAdmissible: hasCompletedEvidence && policyAdmissible,
    errorModel: errorModelConfigOf(basis.errorModel),
    availability: {
      candidate: basis.availability.candidate,
      ...(basis.availability.maxMissingFraction === null
        ? {}
        : { maxMissingFraction: basis.availability.maxMissingFraction }),
    },
  });
  const expectedDecision = explanation.decision;
  if (report.decision !== expectedDecision) {
    ctx.addIssue({
      code: 'custom',
      path: ['decision'],
      message: `decision must be ${expectedDecision}`,
    });
  }
  if (JSON.stringify(basis) !== JSON.stringify(explanation.basis)) {
    ctx.addIssue({
      code: 'custom',
      path: ['decisionBasis'],
      message: `decision basis must be recomputed exactly by ${ERROR_BOUNDS_RULE}`,
    });
  }
  const expectedStatement = buildDecisionStatement(
    expectedDecision,
    report.scope.kind,
    report.scope.id,
    inputArtifact.digest,
  );
  if (report.decisionStatement !== expectedStatement) {
    ctx.addIssue({
      code: 'custom',
      path: ['decisionStatement'],
      message: 'decision statement must exactly bind the decision to scope and input digest',
    });
  }
});

export type ItemResult = z.infer<typeof itemResultSchema>;
export type SingleReport = z.infer<typeof singleReportSchema>;
export type ItemOutcome = z.infer<typeof itemOutcomeSchema>;
export type Comparison = z.infer<typeof comparisonSchema>;
export type ErrorStage = z.infer<typeof errorStageSchema>;
export type { ErrorKind };
export type Decision = SingleReport['decision'];

export type ReportInspection =
  | { contract: typeof SINGLE_REPORT_CONTRACT; report: SingleReport }
  | { contract: typeof SUITE_REPORT_CONTRACT; report: SuiteReport };

/** Parse a single or suite report by its contract, without normalizing it. */
export function parseReportForInspection(raw: unknown): ReportInspection {
  const contract = declaredContract(raw);
  if (contract === SINGLE_REPORT_CONTRACT) {
    singleReportSchema.parse(raw);
    return { contract, report: raw as SingleReport };
  }
  if (contract === SUITE_REPORT_CONTRACT) {
    try {
      return { contract, report: suiteReportSchema.parse(raw) };
    } catch (error) {
      throw new Error(
        `invalid ${SUITE_REPORT_CONTRACT} report: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
  throw new Error(`unsupported report contract: ${contract === undefined ? 'missing' : String(contract)}`);
}

export interface Totals {
  total: number;
  passed: number;
  failed: number;
  abstained: number;
  errored: number;
  candidateErrored: number;
  judgeErrored: number;
  protocolErrored: number;
  evaluated: number;
  evaluationCoverage: number;
  passRate: number;
  regressions: number;
  comparisonCounts: Record<Comparison, number>;
  allErrored: boolean;
}

export function aggregate(items: ItemResult[]): Totals {
  const total = items.length;
  const passed = items.filter((i) => i.pass).length;
  const failed = total - passed;
  const abstained = items.filter((i) => i.outcome === 'abstain').length;
  const errored = items.filter((i) => i.outcome === 'error').length;
  const candidateErrored = items.filter(
    (i) => i.outcome === 'error' && i.errorStage === 'candidate',
  ).length;
  const judgeErrored = items.filter(
    (i) => i.outcome === 'error' && i.errorStage === 'judge',
  ).length;
  const protocolErrored = items.filter(
    (i) => i.outcome === 'error' && i.errorKind === 'protocol',
  ).length;
  const evaluated = total - errored;
  const comparisonCounts: Record<Comparison, number> = {
    regression: 0,
    improvement: 0,
    stable_pass: 0,
    stable_fail: 0,
    unpaired: 0,
  };
  for (const item of items) comparisonCounts[item.comparison] += 1;
  const regressions = comparisonCounts.regression;
  const passRate = total === 0 ? 0 : passed / total;
  const evaluationCoverage = total === 0 ? 0 : evaluated / total;
  const allErrored = total > 0 && errored === total;
  return {
    total,
    passed,
    failed,
    abstained,
    errored,
    candidateErrored,
    judgeErrored,
    protocolErrored,
    evaluated,
    evaluationCoverage,
    passRate,
    regressions,
    comparisonCounts,
    allErrored,
  };
}

/** The single-format rule that produced a decision, in precedence order. */
export type DecisionRule = z.infer<typeof decisionRuleSchema>;
export type DecisionBasis = z.infer<typeof decisionBasisSchema>;

export interface DecisionExplanation {
  decision: Decision;
  rule: DecisionRule;
  /** One plain sentence naming the rule and the counts that triggered it. */
  reason: string;
  basis: DecisionBasis;
}

/** What the single-format decision depends on. */
export interface DecisionInputs {
  items: ItemResult[];
  thresholds: { minPassRate: number; maxRegressions: number };
  /** True when the completed evidence's trust class is admitted by the trust policy. */
  trustAdmissible: boolean;
  errorModel: ErrorModelConfig;
  availability: { candidate: 'missing_evidence' | 'product_failure'; maxMissingFraction?: number };
}

/** How one item takes part in the decision (ADR-0005 as amended by ADR-0012). */
export type ItemDisposition = 'judged' | 'missing' | 'integrity_failure' | 'candidate_failure';

/**
 * An availability failure is one whose final attempt was still retryable: a
 * timeout, a transport failure, HTTP 429, or HTTP 5xx after the last retry.
 */
export function isAvailabilityFailure(item: ItemResult): boolean {
  if (item.outcome !== 'error') return false;
  const ledger = item.errorStage === 'candidate' ? item.attempts.candidate : item.attempts.judge;
  const final = ledger?.at(-1);
  return final?.outcome === 'error' && final.retryable === true;
}

export function itemDisposition(
  item: ItemResult,
  availability: DecisionInputs['availability'],
): ItemDisposition {
  if (item.outcome !== 'error') return 'judged';
  if (item.errorKind === 'protocol') return 'integrity_failure';
  const unavailable = isAvailabilityFailure(item);
  if (item.errorStage === 'candidate') {
    return unavailable && availability.candidate === 'missing_evidence' ? 'missing' : 'candidate_failure';
  }
  return unavailable ? 'missing' : 'integrity_failure';
}

/** Convert a recorded error model back to the configuration that produced it. */
export function errorModelConfigOf(model: ErrorModelRecord): ErrorModelConfig {
  if (model.kind === 'declared') {
    return { kind: 'declared', falsePassRate: model.falsePassRate, falseFailRate: model.falseFailRate };
  }
  if (model.kind === 'votes') return { kind: 'votes', votesPerItem: model.votesPerItem };
  return { kind: 'none' };
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

function boundsItem(item: ItemResult, disposition: ItemDisposition): BoundsItem {
  const votes = item.outcome === 'error' ? undefined : item.votes;
  return {
    id: item.id,
    baselinePass: item.baseline_label === 'pass',
    state: disposition === 'missing' ? 'missing' : item.pass ? 'pass' : 'fail',
    ...(votes === undefined
      ? {}
      : { votes: { pass: votes.filter((vote) => vote.judge.pass).length, total: votes.length } }),
  };
}

function describeModel(model: ErrorModelRecord): string {
  if (model.kind === 'none') return 'assuming an error-free evaluator';
  if (model.kind === 'declared') {
    return `under declared evaluator error rates (false pass ${percent(model.falsePassRate)}, ` +
      `false fail ${percent(model.falseFailRate)})`;
  }
  return `under ${model.votesPerItem}-vote majorities (majority error at most ${percent(model.majorityErrorRateUpper)})`;
}

/**
 * Apply the single-criterion precedence (ADR-0005, amended by ADR-0011 and
 * ADR-0012) and say which rule fired. `decideDecision` is this function's
 * decision, so the explanation cannot drift from the logic.
 *
 * 1. A protocol failure, or a judge failure that is not an availability gap,
 *    is an integrity failure: `inconclusive`.
 * 2. A candidate failure attributable to the candidate blocks.
 * 3. With no judged evidence, or judged evidence the trust policy does not
 *    admit, nothing can be decided: `inconclusive`.
 * 4. Missing items beyond the declared cap: `inconclusive`.
 * 5. Otherwise `dailies/error-bounds/v1` decides: promote only if the worst
 *    case passes the policy, block only if the best case fails it.
 */
export function explainDecision(inputs: DecisionInputs): DecisionExplanation {
  const { items, thresholds } = inputs;
  const availability = {
    candidate: inputs.availability.candidate,
    maxMissingFraction: inputs.availability.maxMissingFraction ?? null,
  };
  const dispositions = items.map((item) => itemDisposition(item, inputs.availability));
  const count = (disposition: ItemDisposition) =>
    dispositions.filter((entry) => entry === disposition).length;
  const missingItems = items.filter((_, index) => dispositions[index] === 'missing').map((item) => item.id);
  const judged = count('judged');
  const total = items.length;
  const boundsItems = items.flatMap((item, index) => {
    const disposition = dispositions[index]!;
    return disposition === 'judged' || disposition === 'missing' ? [boundsItem(item, disposition)] : [];
  });
  const basisFor = (
    precedence: DecisionRule,
    errorModel: ErrorModelRecord,
    bounds: DecisionBasis['bounds'] = null,
    workOrder: WorkOrderEntry[] = [],
  ): DecisionBasis => ({
    boundsRule: ERROR_BOUNDS_RULE,
    confidence: ERROR_BOUNDS_CONFIDENCE,
    precedence,
    errorModel,
    availability,
    missingItems,
    bounds,
    workOrder,
  });
  const early = (decision: Decision, rule: DecisionRule, reason: string): DecisionExplanation => ({
    decision,
    rule,
    reason,
    basis: basisFor(rule, resolveErrorModel(inputs.errorModel, boundsItems)),
  });

  const integrity = count('integrity_failure');
  if (integrity > 0) {
    const protocol = items.filter(
      (item, index) => dispositions[index] === 'integrity_failure' && item.errorKind === 'protocol',
    ).length;
    return early('inconclusive', 'evaluator_or_protocol_failure',
      `${plural(protocol, 'protocol failure')} and ${plural(integrity - protocol, 'judge failure')} ` +
      'that are not availability gaps: the evidence channel cannot be trusted, so the decision is ' +
      'inconclusive (ADR-0005, row 1).');
  }
  const candidateFailures = count('candidate_failure');
  if (candidateFailures > 0) {
    return early('block', 'candidate_execution_failure',
      `${candidateFailures} of ${plural(total, 'candidate execution')} failed in a way attributable ` +
      'to the candidate: a candidate execution failure blocks the release (ADR-0005, row 2).');
  }
  if (judged === 0) {
    return early('inconclusive', 'incomplete_evaluation',
      `none of ${plural(total, 'item')} was judged (${missingItems.length} missing): ` +
      'with no evidence there is nothing to decide.');
  }
  if (!inputs.trustAdmissible) {
    return early('inconclusive', 'evidence_not_admissible',
      'the evidence trust class is not admissible under the trust policy: ' +
      'inadmissible evidence cannot promote or block (ADR-0001).');
  }
  const missingFraction = missingItems.length / total;
  if (availability.maxMissingFraction !== null && missingFraction > availability.maxMissingFraction) {
    return early('inconclusive', 'incomplete_evaluation',
      `${missingItems.length} of ${plural(total, 'item')} are missing (${percent(missingFraction)}), ` +
      `above the declared cap of ${percent(availability.maxMissingFraction)} (ADR-0012).`);
  }

  const result = decideWithinBounds(boundsItems, thresholds, inputs.errorModel);
  const missingNote = missingItems.length === 0
    ? ''
    : ` with ${plural(missingItems.length, 'missing item')} counted both ways`;
  const model = describeModel(result.errorModel);
  if (result.bounds === null) {
    return {
      decision: 'inconclusive',
      rule: 'insufficient_to_decide',
      reason: `no true result is consistent with the verdicts ${model}: the error model contradicts ` +
        'the evidence, so the decision is inconclusive (ADR-0011).',
      basis: basisFor('insufficient_to_decide', result.errorModel, null, result.workOrder),
    };
  }
  const { passCount, regressions } = result.bounds;
  const range = (bounds: { min: number; max: number }) =>
    bounds.min === bounds.max ? `${bounds.min}` : `${bounds.min} to ${bounds.max}`;
  const observed = `true passes ${range(passCount)} of ${total} (minimum ${percent(thresholds.minPassRate)}), ` +
    `regressions ${range(regressions)} (maximum ${thresholds.maxRegressions}), ${model}${missingNote}`;
  if (result.decision === 'promote') {
    return {
      decision: 'promote',
      rule: 'policy_satisfied',
      reason: missingItems.length === 0 && result.errorModel.kind === 'none'
        ? `complete, admissible evidence satisfies the policy: pass rate ${percent(passCount.min / total)} ` +
          `(minimum ${percent(thresholds.minPassRate)}), ${plural(regressions.max, 'regression')} ` +
          `(maximum ${thresholds.maxRegressions}).`
        : `admissible evidence satisfies the policy in its worst case: ${observed}.`,
      basis: basisFor('policy_satisfied', result.errorModel, result.bounds, result.workOrder),
    };
  }
  if (result.decision === 'block') {
    const violations: string[] = [];
    if (passCount.max / total < thresholds.minPassRate) {
      violations.push(`pass rate ${percent(passCount.max / total)} is below the minimum ${percent(thresholds.minPassRate)}`);
    }
    if (regressions.min > thresholds.maxRegressions) {
      violations.push(`${plural(regressions.min, 'regression')} (maximum ${thresholds.maxRegressions})`);
    }
    return {
      decision: 'block',
      rule: 'policy_violation',
      reason: missingItems.length === 0 && result.errorModel.kind === 'none'
        ? `complete, admissible evidence violates the policy: ${violations.join('; ')}.`
        : `admissible evidence violates the policy even in its best case: ${violations.join('; ')} ` +
          `(${model}${missingNote}).`,
      basis: basisFor('policy_violation', result.errorModel, result.bounds, result.workOrder),
    };
  }
  const rule: DecisionRule = missingItems.length > 0 ? 'incomplete_evaluation' : 'insufficient_to_decide';
  return {
    decision: 'inconclusive',
    rule,
    reason: missingItems.length > 0
      ? `the ${plural(missingItems.length, 'missing item')} could change the decision: ${observed}. ` +
        'Missing evidence that matters leaves the decision inconclusive (ADR-0012).'
      : `the evidence is complete but insufficient to decide: ${observed}. ` +
        'A policy outcome that depends on evaluator error is not yet known (ADR-0011).',
    basis: basisFor(rule, result.errorModel, result.bounds, result.workOrder),
  };
}

/** The single-criterion release decision (ADR-0005, ADR-0011, ADR-0012). */
export function decideDecision(inputs: DecisionInputs): Decision {
  return explainDecision(inputs).decision;
}

/** Explain a finished single report's decision from its own recorded fields. */
export function explainReportDecision(
  report: Pick<SingleReport, 'items' | 'thresholds' | 'trust' | 'decisionBasis'>,
): DecisionExplanation {
  const { availability, errorModel } = report.decisionBasis;
  return explainDecision({
    items: report.items,
    thresholds: report.thresholds,
    trustAdmissible: report.trust.status === 'complete' && report.trust.admissible,
    errorModel: errorModelConfigOf(errorModel),
    availability: {
      candidate: availability.candidate,
      ...(availability.maxMissingFraction === null ? {} : { maxMissingFraction: availability.maxMissingFraction }),
    },
  });
}

export function buildDecisionStatement(
  decision: Decision,
  scopeKind: ScopeConfig['kind'],
  scopeId: string,
  inputDigest: string,
): string {
  return `Decision ${decision} for ${scopeKind} scope ${JSON.stringify(scopeId)} over exact JSONL input ${inputDigest}.`;
}

export const EXIT_PROMOTE = 0;
export const EXIT_BLOCK = 1;
export const EXIT_RUN_ERROR = 2;

/**
 * Map a finished report to the CLI exit code. Inconclusive evidence is a run
 * error, not a product-quality verdict.
 */
export function decideExitCode(report: Pick<SingleReport, 'decision'>): number {
  if (report.decision === 'inconclusive') return EXIT_RUN_ERROR;
  return report.decision === 'promote' ? EXIT_PROMOTE : EXIT_BLOCK;
}

const MAX_FAILING_EXAMPLES = 10;

function truncate(s: string, max = 200): string {
  return s.length > max ? s.slice(0, max) + '…' : s;
}

function renderDecisionBasis(basis: DecisionBasis, total: number): string[] {
  const model = basis.errorModel;
  const modelLine = model.kind === 'none'
    ? '- Error model: **none**: verdicts are taken as truth (assumes an error-free evaluator)'
    : model.kind === 'declared'
      ? `- Error model: **declared** (self_reported): false pass rate ${model.falsePassRate}, ` +
        `false fail rate ${model.falseFailRate}`
      : `- Error model: **${model.votesPerItem} votes** per item: ${model.splitItems} of ` +
        `${model.votedItems} items split; one vote errs at most ${model.voteErrorRateUpper}, ` +
        `a majority at most ${model.majorityErrorRateUpper}. Vote agreement bounds random ` +
        'error, not systematic bias.';
  const lines = [
    '## Decision basis',
    '',
    `- Rule: ${basis.boundsRule} at ${basis.confidence * 100}% confidence; precedence: ${basis.precedence}`,
    modelLine,
    `- Candidate availability failures count as: ${basis.availability.candidate}` +
      (basis.availability.maxMissingFraction === null
        ? ''
        : `; at most ${basis.availability.maxMissingFraction * 100}% of items may be missing`),
    `- Missing items: ${basis.missingItems.length}` +
      (basis.missingItems.length === 0 ? '' : ` (${basis.missingItems.slice(0, 20).join(', ')}` +
        `${basis.missingItems.length > 20 ? ', …' : ''})`),
  ];
  if (basis.bounds !== null) {
    const { passCount, regressions } = basis.bounds;
    lines.push(
      `- True passes: ${passCount.min} to ${passCount.max} of ${total}; ` +
        `true regressions: ${regressions.min} to ${regressions.max}`,
    );
  }
  for (const entry of basis.workOrder) {
    if (entry.action === 'rerun_missing_items') {
      lines.push(
        `- To resolve: rerun the ${entry.itemIds.length} missing item(s); ` +
          `the result can be ${entry.reachable.join(' or ')}`,
      );
    } else {
      lines.push(
        `- To resolve: bring the evaluator's per-item error rate to at most ${entry.maxErrorRate}` +
          (entry.suggestedVotesPerItem === null
            ? ''
            : ` (projected: ${entry.suggestedVotesPerItem} votes per item)`) +
          `; the evidence so far points to ${entry.reachable.join(' or ')}`,
      );
    }
  }
  lines.push('');
  return lines;
}

function describeImportedOutcome(outcome: ImportedEvidence['outcome']): string {
  if (outcome.kind === 'platform_pass') return "the platform's own pass/fail (its thresholds act as release policy)";
  return `${outcome.metric ?? 'score'} ≥ ${outcome.minScore}`;
}

export function renderMarkdown(report: SingleReport): string {
  const { totals, thresholds } = report;
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  const heading = report.decision.toUpperCase();
  const trustLine = report.trust.status === 'complete'
    ? `- Trust: **${report.trust.class}** (${report.trust.derivation}; ${report.trust.admissible ? 'admissible' : 'not admissible'})`
    : `- Trust: **unavailable** (${report.trust.derivation}; no completed evidence)`;
  const overrideReason = report.trustPolicy.selfReportedOverride?.reason;

  const lines: string[] = [
    `# Dailies release report: ${heading}`,
    '',
    `- Decision: **${report.decision}**`,
    `- Decided by: ${explainReportDecision(report).reason}`,
    `- Scope: **${report.scope.kind}** (${report.scope.id})`,
    `- Exact input: \`${report.scope.inputArtifact.digest}\``,
    ...(report.importedEvidence === undefined
      ? []
      : [
          `- Imported results: ${report.importedEvidence.kind} \`${report.importedEvidence.digest}\` ` +
          `(${report.importedEvidence.adapter}); outcome ${describeImportedOutcome(report.importedEvidence.outcome)}; ` +
          'candidate outputs are producer-asserted, not executed by Dailies',
        ]),
    trustLine,
    ...(overrideReason === undefined
      ? []
      : [`- Self-reported evidence override: ${overrideReason}`]),
    `- Pass rate: **${pct(totals.passRate)}** (${totals.passed}/${totals.total}) — threshold: ≥ ${pct(thresholds.minPassRate)}`,
    ...(totals.abstained === 0
      ? []
      : [`- Abstained (counted as not passing): ${totals.abstained}`]),
    `- Regressions vs baseline: **${totals.regressions}** — threshold: ≤ ${thresholds.maxRegressions}`,
    `- Comparisons: ${totals.comparisonCounts.regression} regressions, ${totals.comparisonCounts.improvement} improvements, ${totals.comparisonCounts.stable_pass} stable passes, ${totals.comparisonCounts.stable_fail} stable fails, ${totals.comparisonCounts.unpaired} unpaired`,
    `- Errored items (not evaluated): ${totals.errored}`,
    `- Candidate execution errors: ${totals.candidateErrored}`,
    `- Judge errors: ${totals.judgeErrored}`,
    `- Evaluation coverage: **${pct(totals.evaluationCoverage)}** (${totals.evaluated}/${totals.total})`,
    `- Started: ${report.startedAt}`,
    `- Finished: ${report.finishedAt}`,
    '',
    report.decisionStatement,
    '',
    ...renderDecisionBasis(report.decisionBasis, totals.total),
  ];

  if (report.evidence?.provider === 'rubrist') {
    const { evalRunId, receipt, operations } = report.evidence;
    lines.push(
      '## Rubrist evidence audit',
      '',
      `- Status: ${report.evidence.status}`,
      `- Pinned skill version: ${report.evidence.skillVersionId}`,
      ...(evalRunId === undefined ? [] : [`- Eval run: ${evalRunId}`]),
      `- Operations: ${operations.length} (${operations.map((operation) => operation.phase).join(' → ')})`,
      ...(receipt === undefined
        ? []
        : [
            `- Receipt: ${receipt.receiptId}`,
            `- Evidence digest: \`${receipt.evidenceDigest}\``,
          ]),
      '',
    );
  }

  const failing = report.items.filter((i) => !i.pass);
  if (failing.length > 0) {
    lines.push(`## Failing items (${failing.length}${failing.length > MAX_FAILING_EXAMPLES ? `, showing first ${MAX_FAILING_EXAMPLES}` : ''})`, '');
    for (const item of failing.slice(0, MAX_FAILING_EXAMPLES)) {
      lines.push(`### ${item.id}${item.regression ? ' (regression)' : item.outcome === 'abstain' ? ' (abstained)' : ''}`, '');
      lines.push(`- input: \`${truncate(item.input)}\``);
      if (item.baseline_output !== undefined) {
        lines.push(`- baseline_output: \`${truncate(item.baseline_output)}\``);
      }
      lines.push(`- comparison: ${item.comparison}`);
      if (item.candidate_output !== undefined) {
        lines.push(`- candidate_output: \`${truncate(item.candidate_output)}\``);
      }
      if (item.judge) {
        lines.push(`- judge: score=${item.judge.score}${item.judge.reason ? `, reason: ${truncate(item.judge.reason)}` : ''}`);
      }
      if (item.error) {
        lines.push(`- error: ${truncate(item.error)}`);
      }
      lines.push('');
    }
  } else {
    lines.push('All items passed.', '');
  }

  return lines.join('\n');
}
