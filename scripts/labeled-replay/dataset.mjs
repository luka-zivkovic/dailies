// Loads the RAGTruth test split pinned by fixtures/labeled-replay/design-v1.json
// and verifies its bytes. See docs/labeled-replay-v1.md.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
export const DESIGN_PATH = join(ROOT, 'fixtures', 'labeled-replay', 'design-v1.json');

export async function loadDesign(path = DESIGN_PATH) {
  return JSON.parse(await readFile(path, 'utf8'));
}

const sha256 = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

function parseJsonl(bytes, name) {
  return bytes.toString('utf8').split('\n').filter((line) => line.trim() !== '').map((line, index) => {
    try {
      return JSON.parse(line);
    } catch (error) {
      throw new Error(`${name} line ${index + 1} is not JSON`, { cause: error });
    }
  });
}

/**
 * The test split as the design pins it. Truth: a response passes when its
 * quality is "good" and it has no annotated hallucination span.
 */
export async function loadRagTruth(dir, design) {
  const files = {};
  for (const [relative, digest] of Object.entries(design.dataset.files)) {
    const bytes = await readFile(join(dir, relative));
    const observed = sha256(bytes);
    if (observed !== digest) {
      throw new Error(
        `${relative} digest mismatch: expected ${digest}, observed ${observed}. ` +
        `Check out RAGTruth commit ${design.dataset.commit}.`,
      );
    }
    files[relative] = bytes;
  }
  const sources = new Map(
    parseJsonl(files['dataset/source_info.jsonl'], 'source_info.jsonl').map((entry) => [entry.source_id, entry]),
  );
  const responses = parseJsonl(files['dataset/response.jsonl'], 'response.jsonl')
    .filter((entry) => entry.split === design.dataset.split);
  const byModel = new Map();
  for (const entry of responses) {
    if (!sources.has(entry.source_id)) throw new Error(`response ${entry.id} has no source ${entry.source_id}`);
    const models = byModel.get(entry.model) ?? new Map();
    if (models.has(entry.source_id)) throw new Error(`two ${entry.model} responses for source ${entry.source_id}`);
    models.set(entry.source_id, {
      id: entry.id,
      model: entry.model,
      sourceId: entry.source_id,
      text: entry.response,
      truePass: entry.quality === 'good' && entry.labels.length === 0,
    });
    byModel.set(entry.model, models);
  }
  const sourceIds = [...new Set(responses.map((entry) => entry.source_id))].sort();
  if (sourceIds.length !== design.dataset.expectedSources || responses.length !== design.dataset.expectedResponses) {
    throw new Error(
      `expected ${design.dataset.expectedSources} sources and ${design.dataset.expectedResponses} responses, ` +
      `found ${sourceIds.length} and ${responses.length}`,
    );
  }
  for (const [model, entries] of byModel) {
    if (entries.size !== sourceIds.length) throw new Error(`${model} answers ${entries.size} of ${sourceIds.length} sources`);
  }
  return {
    sourceIds,
    models: [...byModel.keys()].sort(),
    prompt: (sourceId) => sources.get(sourceId).prompt,
    taskType: (sourceId) => sources.get(sourceId).task_type,
    response: (model, sourceId) => {
      const entry = byModel.get(model)?.get(sourceId);
      if (entry === undefined) throw new Error(`no ${model} response for source ${sourceId}`);
      return entry;
    },
    responses: () => [...byModel.values()].flatMap((entries) => [...entries.values()]),
  };
}
