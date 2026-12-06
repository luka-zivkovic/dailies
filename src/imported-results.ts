/**
 * Import-only result adapters (ADR-0006, option B).
 *
 * Each adapter reads one evaluation platform's own result file and turns it
 * into per-case verdicts that Dailies maps onto the declared JSONL scope by an
 * exact key. Dailies attests only to the bytes it read: it did not run the
 * candidate or the platform's checks, so the evidence is `self_reported`
 * whatever the file says, and the candidate outputs are producer-asserted.
 *
 * Field mappings were written against the platforms' published package
 * sources (type definitions and serializers), not captured runs:
 *
 * - `promptfoo-results`: promptfoo 0.127.0, `promptfoo eval -o results.json`,
 *   an `OutputFile` whose `results` is an `EvaluateSummaryV3` (`version: 3`).
 * - `deepeval-test-run`: deepeval 4.3.7, a `TestRun` serialized by alias
 *   (`test_run_<timestamp>.json` in the results folder, or
 *   `.deepeval/.latest_run_full.json`); the file carries no schema version.
 * - `braintrust-experiment`: braintrust (TypeScript SDK) 4.0.0, the array of
 *   experiment records that `experiment.fetchedData()` returns, written as
 *   JSON; the file carries no schema version.
 *
 * docs/imported-results.md documents every field used.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { ImportedJudgeConfig, ImportKind, InputItem } from './config.js';

/** The adapter contract each import kind is read under. */
export const IMPORT_ADAPTERS = {
  'promptfoo-results': 'dailies/import-promptfoo-results/v1',
  'deepeval-test-run': 'dailies/import-deepeval-test-run/v1',
  'braintrust-experiment': 'dailies/import-braintrust-experiment/v1',
} as const satisfies Record<ImportKind, string>;

/** The trust derivation recorded for each import kind; the class is always `self_reported`. */
export const IMPORT_TRUST_DERIVATIONS = {
  'promptfoo-results': 'promptfoo_results_v1',
  'deepeval-test-run': 'deepeval_test_run_v1',
  'braintrust-experiment': 'braintrust_experiment_v1',
} as const satisfies Record<ImportKind, string>;

export type ImportTrustDerivation = (typeof IMPORT_TRUST_DERIVATIONS)[ImportKind];

/** One platform case after its adapter, before mapping to the declared scope. */
export interface ImportedCase {
  /** Position in the file, for diagnostics. */
  index: number;
  /** The value at `caseKey`, or undefined when the case has none. */
  key: string | undefined;
  /** The candidate output the platform recorded, as a string. */
  output: string;
  verdict:
    | { status: 'completed'; score: number; pass: boolean; reason?: string }
    | { status: 'error'; message: string };
}

export interface ImportedResults {
  kind: ImportKind;
  digest: string;
  byteLength: number;
  /** Cases in the file after `select`, before mapping. */
  caseCount: number;
  /** The platform case for each declared item, in corpus order. */
  byItemId: Map<string, ImportedCase>;
}

const sha256 = (bytes: Uint8Array) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

function outputText(value: unknown): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** Read a dot path; a string or an integer at the end is the case key. */
function keyAt(value: unknown, path: string): string | undefined {
  let current: unknown = value;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object' || !Object.hasOwn(current, segment)) return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  if (typeof current === 'string') return current;
  if (typeof current === 'number' && Number.isSafeInteger(current)) return String(current);
  return undefined;
}

function thresholdVerdict(
  score: number | null | undefined,
  minScore: number,
  label: string,
): ImportedCase['verdict'] {
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return { status: 'error', message: `the case has no numeric ${label}` };
  }
  const pass = score >= minScore;
  return { status: 'completed', score, pass, reason: `${label} ${score} ${pass ? '>=' : '<'} ${minScore}` };
}

const nullableString = z.string().nullable().optional();

// promptfoo 0.127.0: EvaluateResult, GradingResult, ResultFailureReason.
const promptfooResultSchema = z.looseObject({
  provider: z.looseObject({ id: z.string(), label: z.string().optional() }),
  prompt: z.looseObject({ label: z.string() }),
  response: z.looseObject({ output: z.unknown().optional() }).nullable().optional(),
  /**
   * Set for errors and, by `applyGradingResult`, to the assertion's reason
   * when a check fails, so it does not mark an error by itself.
   */
  error: nullableString,
  /** 0 none, 1 assertion failed, 2 error: the only error signal. */
  failureReason: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  success: z.boolean(),
  score: z.number(),
  namedScores: z.record(z.string(), z.number()),
  gradingResult: z.looseObject({ reason: z.string().optional() }).nullable().optional(),
});
const promptfooFileSchema = z.looseObject({
  results: z.looseObject({
    version: z.literal(3, 'only promptfoo results files with results.version 3 are supported'),
    results: z.array(promptfooResultSchema),
  }),
});

function promptfooCases(raw: unknown, judge: ImportedJudgeConfig): ImportedCase[] {
  const file = promptfooFileSchema.parse(raw);
  const { select, outcome } = judge;
  return file.results.results.flatMap((result, index): ImportedCase[] => {
    if (select?.provider !== undefined && result.provider.id !== select.provider && result.provider.label !== select.provider) {
      return [];
    }
    if (select?.prompt !== undefined && result.prompt.label !== select.prompt) return [];
    const base = { index, key: keyAt(result, judge.caseKey), output: outputText(result.response?.output) };
    if (result.failureReason === 2) {
      return [{ ...base, verdict: { status: 'error', message: `promptfoo reported an error: ${result.error || 'failureReason ERROR'}` } }];
    }
    if (outcome.kind === 'platform_pass') {
      const reason = result.gradingResult?.reason ?? (result.success ? undefined : result.error ?? undefined);
      return [{
        ...base,
        verdict: {
          status: 'completed',
          score: result.score,
          pass: result.success,
          reason: `promptfoo ${result.success ? 'passed' : 'failed'} the case${reason ? `: ${reason}` : ''}`,
        },
      }];
    }
    const score = outcome.metric === undefined ? result.score : result.namedScores[outcome.metric];
    return [{ ...base, verdict: thresholdVerdict(score, outcome.minScore, outcome.metric ?? 'score') }];
  });
}

// deepeval 4.3.7: TestRun, LLMApiTestCase, MetricData, serialized by alias without nulls.
const deepevalMetricSchema = z.looseObject({
  name: z.string(),
  score: z.number().nullable().optional(),
  threshold: z.number().nullable().optional(),
  success: z.boolean().nullable().optional(),
  error: nullableString,
});
const deepevalCaseSchema = z.looseObject({
  name: z.string(),
  actualOutput: nullableString,
  success: z.boolean().nullable().optional(),
  metricsData: z.array(deepevalMetricSchema).nullable().optional(),
});
const deepevalRunSchema = z.looseObject({
  testCases: z.array(deepevalCaseSchema),
  conversationalTestCases: z.array(z.unknown()).max(0, 'conversational test cases are not supported').optional(),
});

function deepevalCases(raw: unknown, judge: ImportedJudgeConfig): ImportedCase[] {
  // `.deepeval/.latest_test_run.json` wraps the run under `testRunData`.
  const unwrapped = raw !== null && typeof raw === 'object' && 'testRunData' in raw
    ? (raw as { testRunData: unknown }).testRunData
    : raw;
  const run = deepevalRunSchema.parse(unwrapped);
  const { outcome } = judge;
  return run.testCases.map((testCase, index): ImportedCase => {
    const base = { index, key: keyAt(testCase, judge.caseKey), output: outputText(testCase.actualOutput) };
    const metrics = testCase.metricsData ?? [];
    const failed = metrics.find((metric) => typeof metric.error === 'string' && metric.error !== '');
    if (failed !== undefined) {
      return { ...base, verdict: { status: 'error', message: `deepeval metric ${failed.name} errored: ${failed.error}` } };
    }
    if (outcome.kind === 'platform_pass') {
      if (typeof testCase.success !== 'boolean') {
        return { ...base, verdict: { status: 'error', message: 'deepeval recorded no success for the test case' } };
      }
      const summary = metrics
        .map((metric) => `${metric.name} ${metric.score ?? 'no score'}${metric.success === false ? ' (failed)' : ''}`)
        .join('; ');
      return {
        ...base,
        verdict: {
          status: 'completed',
          score: testCase.success ? 1 : 0,
          pass: testCase.success,
          reason: `deepeval ${testCase.success ? 'passed' : 'failed'} the test case${summary ? `: ${summary}` : ''}`,
        },
      };
    }
    const named = metrics.filter((metric) => metric.name === outcome.metric);
    if (named.length !== 1) {
      return {
        ...base,
        verdict: { status: 'error', message: `deepeval recorded ${named.length} results for metric ${outcome.metric}` },
      };
    }
    return { ...base, verdict: thresholdVerdict(named[0]!.score, outcome.minScore, outcome.metric!) };
  });
}

// braintrust 4.0.0: ExperimentEvent rows as fetched from an experiment.
const braintrustRecordSchema = z.looseObject({
  span_id: z.string().optional(),
  root_span_id: z.string().optional(),
  is_root: z.boolean().nullable().optional(),
  output: z.unknown().optional(),
  error: z.unknown().optional(),
  scores: z.record(z.string(), z.number().nullable()).nullable().optional(),
});

function isRootSpan(record: z.infer<typeof braintrustRecordSchema>): boolean {
  if (typeof record.is_root === 'boolean') return record.is_root;
  return record.span_id === record.root_span_id;
}

function braintrustCases(raw: unknown, judge: ImportedJudgeConfig): ImportedCase[] {
  const records = z.array(braintrustRecordSchema).parse(raw);
  const { outcome } = judge;
  if (outcome.kind !== 'score_threshold' || outcome.metric === undefined) {
    throw new Error('braintrust-experiment needs a score_threshold outcome with a metric');
  }
  return records.flatMap((record, index): ImportedCase[] => {
    // Child spans (LLM calls, scorers) are not cases; their scores are on the root.
    if (!isRootSpan(record)) return [];
    const base = { index, key: keyAt(record, judge.caseKey), output: outputText(record.output) };
    if (record.error !== undefined && record.error !== null && record.error !== '') {
      return [{ ...base, verdict: { status: 'error', message: `braintrust recorded an error: ${outputText(record.error)}` } }];
    }
    return [{ ...base, verdict: thresholdVerdict(record.scores?.[outcome.metric!], outcome.minScore, outcome.metric!) }];
  });
}

const ADAPTERS: Record<ImportKind, (raw: unknown, judge: ImportedJudgeConfig) => ImportedCase[]> = {
  'promptfoo-results': promptfooCases,
  'deepeval-test-run': deepevalCases,
  'braintrust-experiment': braintrustCases,
};

const MAX_LISTED = 5;

function listed(values: string[]): string {
  const shown = values.slice(0, MAX_LISTED).map((value) => JSON.stringify(value)).join(', ');
  return values.length > MAX_LISTED ? `${shown}, and ${values.length - MAX_LISTED} more` : shown;
}

/**
 * Map platform cases onto the declared scope, one to one by exact key. Any
 * case without a key, a key on several cases (repeats and trials included),
 * a declared item without a case, or a case outside the declared scope stops
 * the run before a decision: the file does not describe the declared scope.
 */
export function mapImportedCases(
  items: InputItem[],
  cases: ImportedCase[],
  judge: ImportedJudgeConfig,
): Map<string, ImportedCase> {
  const byKey = new Map<string, ImportedCase[]>();
  const keyless: number[] = [];
  for (const entry of cases) {
    if (entry.key === undefined) {
      keyless.push(entry.index);
      continue;
    }
    byKey.set(entry.key, [...(byKey.get(entry.key) ?? []), entry]);
  }
  const declared = new Set(items.map((item) => item.id));
  const problems: string[] = [];
  if (keyless.length > 0) {
    problems.push(`${keyless.length} case(s) have no string or integer at ${judge.caseKey} (file positions ${listed(keyless.map(String))})`);
  }
  const duplicated = [...byKey].filter(([, entries]) => entries.length > 1).map(([key]) => key);
  if (duplicated.length > 0) {
    problems.push(
      `${duplicated.length} key(s) appear on more than one case (${listed(duplicated)}); repeated runs and trials ` +
      'need a declared trial rule, which imports do not support yet',
    );
  }
  const missing = items.filter((item) => !byKey.has(item.id)).map((item) => item.id);
  if (missing.length > 0) problems.push(`${missing.length} declared item(s) have no case (${listed(missing)})`);
  const extra = [...byKey.keys()].filter((key) => !declared.has(key));
  if (extra.length > 0) problems.push(`${extra.length} case key(s) are outside the declared scope (${listed(extra)})`);
  if (problems.length > 0) {
    throw new Error(
      `imported ${judge.kind} results do not map one to one onto the declared scope by ${judge.caseKey}: ` +
      `${problems.join('; ')}`,
    );
  }
  return new Map(items.map((item) => [item.id, byKey.get(item.id)![0]!]));
}

/**
 * Read, digest-check, and adapt a result file, then map it onto the declared
 * items. Every failure throws before a decision is made.
 */
export async function loadImportedResults(
  judge: ImportedJudgeConfig,
  items: InputItem[],
): Promise<ImportedResults> {
  let bytes: Buffer;
  try {
    bytes = await readFile(judge.path);
  } catch (error) {
    throw new Error(`could not read imported results ${judge.path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const digest = sha256(bytes);
  if (digest !== judge.digest) {
    throw new Error(
      `imported results digest mismatch for ${judge.path}: declared ${judge.digest}, observed ${digest}. ` +
      'Re-pin judge.digest only if this is the result file you mean to release on.',
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new Error(`imported results ${judge.path} are not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  let cases: ImportedCase[];
  try {
    cases = ADAPTERS[judge.kind](raw, judge);
  } catch (error) {
    const detail = error instanceof z.ZodError ? z.prettifyError(error) : error instanceof Error ? error.message : String(error);
    throw new Error(`imported results ${judge.path} are not a supported ${judge.kind} file (${IMPORT_ADAPTERS[judge.kind]}): ${detail}`);
  }
  return {
    kind: judge.kind,
    digest,
    byteLength: bytes.byteLength,
    caseCount: cases.length,
    byItemId: mapImportedCases(items, cases, judge),
  };
}
