# Labeled-replay benchmark v1

Status: **preregistered**. The design in
[`fixtures/labeled-replay/design-v1.json`](../fixtures/labeled-replay/design-v1.json)
was committed before any judge verdict was recorded. Results are added below
once recorded, and any change to the design after that point is listed as a
deviation.

This is Dailies-only evidence. It runs no other tool and supports no
comparative claim; decision gate 5 is unchanged.

## The question

The [seeded decision-correctness gate](decision-correctness-v1.md) measures
the decision rule against a mock judge whose mistakes are random and
independent. Real judges are not like that. Their mistakes cluster on hard
items, and repeated votes from one model tend to share them. The
[error-bounds rule](error-bounds-v1.md) names this as its main v1 limit: votes
that agree but are wrong together get a small bound.

This benchmark asks what the rule does with a real judge and real ground
truth:

1. How often does each error model promote a change that human labels say
   should be blocked, or block one they say should be promoted?
2. Do the bounds in `decisionBasis` contain the true counts as often as the
   rule's 95% level claims?
3. What does safety cost, in `inconclusive` decisions and judge calls?

## Data and truth

[RAGTruth](https://github.com/ParticleMedia/RAGTruth) (MIT) holds responses
from six models to the same retrieval-augmented prompts (question answering,
data-to-text, and news summarization), each annotated by people for
hallucinated spans. Its test split has 450 prompts, each answered by all six
models: 2,700 responses. A response **truly passes** when its quality is
`good` and it has no annotated span. The files are pinned by commit and
SHA-256.

Population pass rates under that truth, over the 450 test prompts:

| Model | True pass rate |
| --- | --- |
| gpt-4-0613 | 0.907 |
| gpt-3.5-turbo-0613 | 0.878 |
| llama-2-70b-chat | 0.618 |
| llama-2-13b-chat | 0.540 |
| llama-2-7b-chat | 0.496 |
| mistral-7B-instruct | 0.411 |

## Design

Each **release pair** treats one model as the baseline and another as the
candidate. Every prompt is a release item, its baseline label is the
baseline model's true label, and the candidate's output is its recorded
response.

| Pair | Change | Policy | Population numbers |
| --- | --- | --- | --- |
| `gpt35-to-gpt4` | upgrade, near tie | pass rate | candidate 0.907 |
| `llama7b-to-llama70b` | upgrade | pass rate | candidate 0.618 |
| `llama13b-to-llama7b` | downgrade, small | regression cap | 18.2% regressions |
| `llama70b-to-mistral7b` | downgrade, large | regression cap | 30.7% regressions |

Thresholds are set by a rule fixed in advance, from the population numbers,
so that the true decision is close to a coin flip at `delta` 0 and mostly
one way at ±0.05. A pass-rate policy sets `minPassRate` to the candidate's
population rate plus `delta`; a regression policy sets `maxRegressions` to N
times the population regression share plus `delta`. Easy pairs prove
nothing, so every pair is tested near its boundary.

For each pair and corpus size (100 and 200 items), 100 corpora are drawn
without replacement with fixed seeds. The **truth** for a run is the policy
applied to the true labels of that run's corpus, the same definition the
seeded gate uses.

**The judge.** A Claude model reads the original task prompt (which contains
the source material) and the response, and returns `{reason, pass}` under a
fixed rubric. Five votes are recorded per response through the Message
Batches API, at the model's default sampling (current models take no
`temperature`). Only the candidate models' responses are judged, because
baseline labels are true labels: 1,800 responses and 9,000 judge calls per
judge model. Votes are recorded once and replayed many times, so the paid part
is fixed.

**Pilot.** Before the full recording, the five votes for 10 sources of each
candidate model (200 calls) are recorded to check parsing, null votes, and
token use. If the protocol does not change, the pilot votes are part of the
recording. If it changes, every vote is recorded again and the change is
listed as a deviation.

**The engine.** Every run uses the real `runShadow` engine from `dist/`, with
a local HTTP candidate that returns the recorded response and a local HTTP
judge that returns the recorded votes. A vote that could not be recorded is
an HTTP 503, so its item is missing evidence (ADR-0012). Each corpus runs
under five error models:

| Model | Configuration | Votes used |
| --- | --- | --- |
| `none` | `errorModel: none` | first |
| `votes3` | `errorModel: votes`, 3 | first three |
| `votes5` | `errorModel: votes`, 5 | all five |
| `declared_point` | `errorModel: declared`, the first vote's error rates measured on the prompts outside the run's corpus | first |
| `declared_upper` | as above, each rate at the upper end of its 95% Wilson interval | first |

The `declared` rates are cross-fitted: a run never calibrates on its own
items.

**Scale.** 4 pairs × 2 sizes × 100 corpora × 3 deltas × 5 error models =
12,000 engine runs per judge model.

## What would count

Fixed before recording (`interpretation` in the design file):

- The rule's safety claim holds on this data only if `votes3`, `votes5`, and
  `declared_upper` produce **zero false promotions** in every pair, size, and
  delta.
- The votes bound is called reliable for a judge only if **pass-count
  coverage is at least 0.90** in every pair and size under `votes3` and
  `votes5`. Below that, the results say the independence assumption failed on
  real judge errors.
- False promotions under `none` and `declared_point` are reported, not
  treated as a failure of the rule. Those models state assumptions that this
  benchmark measures.

## Limits

- One task family (RAG faithfulness), one rubric, and the judge models
  recorded. Results do not transfer to other tasks.
- Baseline labels are the true labels, which is generous to Dailies. A real
  corpus carries historical labels with their own errors.
- The 100 corpora of a pair and size are drawn from the same 450 prompts, so
  they overlap and are not independent. The counts describe these seeds, not
  a population rate.
- Human annotation is the truth. RAGTruth's annotators can also be wrong,
  and judge "errors" that are actually annotation errors count against the
  judge.
- Dailies' author designed the benchmark. Preregistration limits but does not
  remove that bias.

## Reproduce

```sh
npm ci && npm run build
git clone https://github.com/ParticleMedia/RAGTruth /path/to/RAGTruth
git -C /path/to/RAGTruth checkout c103204b9ce28d6bbad859304bf30de72b8ed8fe

# Free checks of the harness: a perfect judge, then independent random flips.
node scripts/labeled-replay/replay.mjs --ragtruth /path/to/RAGTruth --judge oracle
node scripts/labeled-replay/replay.mjs --ragtruth /path/to/RAGTruth --judge synthetic

# Record real verdicts (paid; needs Anthropic API credentials in
# ANTHROPIC_API_KEY). The dry run prints the request count and a rough cost
# for the batch prices you pass, in USD per million tokens. A paid run refuses
# to start unless the design file is committed and --expect-requests matches
# the number of requests it would submit. Batch ids are kept in a state file,
# so a rerun resumes instead of paying twice.
node scripts/labeled-replay/record.mjs --ragtruth /path/to/RAGTruth --model <model> \
  --dry-run --price-in <usd> --price-out <usd>
node scripts/labeled-replay/record.mjs --ragtruth /path/to/RAGTruth --model <model> \
  --pilot 10 --expect-requests 200
node scripts/labeled-replay/record.mjs --ragtruth /path/to/RAGTruth --model <model> \
  --expect-requests 8800

# Replay the recorded verdicts through the engine.
node scripts/labeled-replay/replay.mjs --ragtruth /path/to/RAGTruth \
  --verdicts fixtures/labeled-replay/verdicts-<model>.jsonl.gz
```

## Results

Not yet recorded.
