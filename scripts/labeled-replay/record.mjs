// Records judge votes for the labeled-replay benchmark (docs/labeled-replay-v1.md)
// through the Anthropic Message Batches API. Paid: run --dry-run first.
//
//   node scripts/labeled-replay/record.mjs --ragtruth <dir> --model <model> --dry-run [--price-in <usd> --price-out <usd>]
//   node scripts/labeled-replay/record.mjs --ragtruth <dir> --model <model> --pilot 10 --expect-requests <n>
//   node scripts/labeled-replay/record.mjs --ragtruth <dir> --model <model> --expect-requests <n>
//
// Credentials come from the SDK's usual environment (ANTHROPIC_API_KEY).
//
// Every request is the design's judge prompt for one candidate response, sent
// design.judge.votesRecorded times. Batch ids are saved to a state file as
// soon as each batch is created, so a rerun resumes: it submits only requests
// no saved batch holds, waits for every batch to end, and rebuilds the
// verdicts file from all results. A pilot (--pilot n) records the first n
// sources of each candidate model; a later full run reuses its votes.
//
// A vote is null when its request errored, expired, or was canceled, when the
// model refused or hit max_tokens, or when its JSON did not parse (the
// design's missingVote rule). Nothing is resubmitted.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { DESIGN_PATH, loadDesign, loadRagTruth } from './dataset.mjs';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const CUSTOM_ID = /^r([A-Za-z0-9_]+)-v(\d+)$/;

const sha256 = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const u01 = (...parts) => createHash('sha256').update(parts.join('\u0000')).digest().readUInt32BE(0) / 2 ** 32;

/** Models whose responses the judge sees: the candidates of the design's pairs. */
export function judgedModels(design) {
  return [...new Set(design.pairs.map((pair) => pair.candidate))].sort();
}

/** The first n sources in the pilot's fixed hash order, or every source. */
export function selectSources(design, sourceIds, pilot) {
  if (pilot === undefined) return [...sourceIds];
  return [...sourceIds]
    .sort((a, b) => u01(design.benchmark, 'pilot', a) - u01(design.benchmark, 'pilot', b) || a.localeCompare(b))
    .slice(0, pilot)
    .sort();
}

/** The design's user message, filled in one pass so no field is substituted twice. */
export function userMessage(design, prompt, response) {
  const values = { prompt, response, instructions: design.judge.instructions };
  return design.judge.userTemplate.replace(/\{(prompt|response|instructions)\}/g, (_, key) => values[key]);
}

export function buildRequests({ data, design, model, pilot }) {
  const sources = selectSources(design, data.sourceIds, pilot);
  const requests = [];
  for (const candidate of judgedModels(design)) {
    for (const sourceId of sources) {
      const entry = data.response(candidate, sourceId);
      const params = {
        model,
        max_tokens: design.judge.maxTokens,
        system: design.judge.system,
        messages: [{ role: 'user', content: userMessage(design, data.prompt(sourceId), entry.text) }],
        output_config: {
          effort: design.judge.effort,
          format: { type: 'json_schema', schema: design.judge.schema },
        },
      };
      for (let vote = 0; vote < design.judge.votesRecorded; vote += 1) {
        requests.push({ custom_id: `r${entry.id}-v${vote}`, params });
      }
    }
  }
  return requests;
}

/** One batch result as a vote ({pass, reason}) or null, with why it is null. */
export function voteFromResult(result) {
  if (result.type !== 'succeeded') {
    const detail = result.type === 'errored' ? result.error?.error?.type ?? 'unknown' : undefined;
    return { vote: null, nullReason: detail === undefined ? result.type : `errored:${detail}` };
  }
  const message = result.message;
  if (message.stop_reason === 'refusal' || message.stop_reason === 'max_tokens') {
    return { vote: null, nullReason: message.stop_reason, usage: message.usage };
  }
  const text = message.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
  try {
    const parsed = JSON.parse(text);
    if (typeof parsed?.pass === 'boolean' && typeof parsed?.reason === 'string') {
      return { vote: { pass: parsed.pass, reason: parsed.reason }, usage: message.usage };
    }
  } catch {
    // fall through to unparseable
  }
  return { vote: null, nullReason: 'unparseable', usage: message.usage };
}

function addUsage(total, usage) {
  if (usage === undefined) return;
  total.inputTokens += usage.input_tokens ?? 0;
  total.outputTokens += usage.output_tokens ?? 0;
  total.cacheCreationInputTokens += usage.cache_creation_input_tokens ?? 0;
  total.cacheReadInputTokens += usage.cache_read_input_tokens ?? 0;
  total.thinkingTokens += usage.output_tokens_details?.thinking_tokens ?? 0;
}

function assertPreregistered() {
  const path = DESIGN_PATH.slice(ROOT.length + 1);
  try {
    execFileSync('git', ['-C', ROOT, 'ls-files', '--error-unmatch', path], { stdio: 'ignore' });
  } catch {
    throw new Error(`${path} is not committed: commit the design before recording any verdict`);
  }
  const changed = execFileSync('git', ['-C', ROOT, 'status', '--porcelain', '--', path], { encoding: 'utf8' });
  if (changed.trim() !== '') throw new Error(`${path} has uncommitted changes: commit them before recording`);
}

async function readState(path, model, designDigest) {
  if (!existsSync(path)) return { model, designDigest, batches: [] };
  const state = JSON.parse(await readFile(path, 'utf8'));
  if (state.model !== model) throw new Error(`${path} records model ${state.model}, not ${model}`);
  if (state.designDigest !== designDigest) {
    throw new Error(`${path} was recorded under design ${state.designDigest}; the design is now ${designDigest}`);
  }
  return state;
}

async function writeAtomic(path, bytes) {
  await writeFile(`${path}.tmp`, bytes);
  await rename(`${path}.tmp`, path);
}

const sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms));

async function waitForBatches(client, state, pollSeconds) {
  const ended = new Map();
  for (;;) {
    for (const batch of state.batches) {
      if (ended.has(batch.id)) continue;
      const current = await client.messages.batches.retrieve(batch.id);
      if (current.processing_status === 'ended') ended.set(batch.id, current);
      else process.stderr.write(`${batch.id}: ${current.processing_status}, ${JSON.stringify(current.request_counts)}\n`);
    }
    if (ended.size === state.batches.length) return ended;
    await sleep(pollSeconds * 1000);
  }
}

function parseArgs(argv) {
  const flags = new Set(['dry-run']);
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    if (!name.startsWith('--')) throw new Error(`unexpected argument ${name}`);
    const key = name.slice(2);
    if (flags.has(key)) args[key] = true;
    else {
      args[key] = argv[index + 1];
      index += 1;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.ragtruth === undefined || args.model === undefined) throw new Error('--ragtruth <dir> and --model <model> are required');
  if (!/^[A-Za-z0-9._-]+$/.test(args.model)) throw new Error(`model id ${args.model} has unexpected characters`);
  const design = await loadDesign();
  const designDigest = sha256(await readFile(DESIGN_PATH));
  const data = await loadRagTruth(resolve(args.ragtruth), design);
  const pilot = args.pilot === undefined ? undefined : Number(args.pilot);
  const requests = buildRequests({ data, design, model: args.model, pilot });
  const out = resolve(args.out ?? join(ROOT, 'fixtures', 'labeled-replay',
    `verdicts-${args.model}${pilot === undefined ? '' : `-pilot${pilot}`}.jsonl.gz`));
  const statePath = resolve(args.state ?? join(ROOT, 'fixtures', 'labeled-replay', `.record-${args.model}.state.json`));
  const state = await readState(statePath, args.model, designDigest);
  const submitted = new Set(state.batches.flatMap((batch) => batch.customIds));
  const pending = requests.filter((request) => !submitted.has(request.custom_id));

  const chars = pending.reduce((sum, request) =>
    sum + request.params.system.length + request.params.messages[0].content.length, 0);
  const estimate = {
    requests: requests.length,
    alreadySubmitted: requests.length - pending.length,
    toSubmit: pending.length,
    roughInputTokens: Math.round(chars / 3.5),
  };
  if (args['price-in'] !== undefined && args['price-out'] !== undefined) {
    const priceIn = Number(args['price-in']);
    const priceOut = Number(args['price-out']);
    const inputUsd = (estimate.roughInputTokens / 1e6) * priceIn;
    estimate.roughCostUsd = Object.fromEntries([300, 1000, 3000].map((perRequest) =>
      [`at${perRequest}OutputTokensPerRequest`, Number((inputUsd + (pending.length * perRequest / 1e6) * priceOut).toFixed(2))]));
  }
  process.stderr.write(`${JSON.stringify(estimate)}\n`);
  if (args['dry-run']) return;

  assertPreregistered();
  if (pending.length > 0 && Number(args['expect-requests']) !== pending.length) {
    throw new Error(`${pending.length} requests would be submitted; rerun with --expect-requests ${pending.length} to confirm`);
  }
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic();
  const chunk = Number(args.chunk ?? 3000);
  for (let start = 0; start < pending.length; start += chunk) {
    const slice = pending.slice(start, start + chunk);
    const batch = await client.messages.batches.create({ requests: slice });
    state.batches.push({ id: batch.id, createdAt: batch.created_at, customIds: slice.map((request) => request.custom_id) });
    await writeAtomic(statePath, JSON.stringify(state, null, 1) + '\n');
    process.stderr.write(`created ${batch.id} with ${slice.length} requests\n`);
  }

  const ended = await waitForBatches(client, state, Number(args['poll-seconds'] ?? 60));
  const wanted = new Set(requests.map((request) => request.custom_id));
  const results = new Map();
  const usage = { inputTokens: 0, outputTokens: 0, cacheCreationInputTokens: 0, cacheReadInputTokens: 0, thinkingTokens: 0 };
  const nullReasons = {};
  for (const batch of state.batches) {
    for await (const entry of await client.messages.batches.results(batch.id)) {
      if (!wanted.has(entry.custom_id)) continue;
      const parsed = voteFromResult(entry.result);
      results.set(entry.custom_id, parsed.vote);
      addUsage(usage, parsed.usage);
      if (parsed.vote === null) nullReasons[parsed.nullReason] = (nullReasons[parsed.nullReason] ?? 0) + 1;
    }
  }
  const missing = [...wanted].filter((id) => !results.has(id));
  for (const id of missing) results.set(id, null);
  if (missing.length > 0) nullReasons.noResult = missing.length;

  const byResponse = new Map();
  for (const [customId, vote] of results) {
    const [, responseId, index] = customId.match(CUSTOM_ID);
    const votes = byResponse.get(responseId) ?? Array(design.judge.votesRecorded).fill(null);
    votes[Number(index)] = vote;
    byResponse.set(responseId, votes);
  }
  const responses = new Map(data.responses().map((entry) => [entry.id, entry]));
  const lines = [...byResponse.keys()].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)).map((responseId) => {
    const entry = responses.get(responseId);
    return JSON.stringify({ responseId, model: entry.model, sourceId: entry.sourceId, votes: byResponse.get(responseId) });
  });
  const endedAt = [...ended.values()].map((batch) => batch.ended_at).sort().at(-1);
  const header = {
    header: true,
    benchmark: design.benchmark,
    design: designDigest,
    judgeModel: args.model,
    effort: design.judge.effort,
    maxTokens: design.judge.maxTokens,
    votesRecorded: design.judge.votesRecorded,
    pilot: pilot ?? null,
    responses: lines.length,
    requests: requests.length,
    batches: state.batches.map((batch) => batch.id),
    endedAt,
    usage,
    nullVotes: nullReasons,
  };
  await writeAtomic(out, gzipSync([JSON.stringify(header), ...lines].join('\n') + '\n', { level: 9 }));
  process.stderr.write(`wrote ${out}\n${JSON.stringify(header)}\n`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
