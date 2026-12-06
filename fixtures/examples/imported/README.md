# Imported result examples

Release decisions over result files from Promptfoo, DeepEval, and Braintrust
(ADR-0006). See [docs/imported-results.md](../../../docs/imported-results.md).

| File | What it is |
| --- | --- |
| `cases.jsonl` | Six refund questions with baseline labels: the declared scope. |
| `promptfoo-results.json` | A promptfoo 0.127.0 `OutputFile` (`results.version` 3) comparing two providers. The config selects `candidate`. |
| `deepeval-test-run.json` | A deepeval 4.3.7 `TestRun` serialized by alias, one `Answer Relevancy` metric per case. |
| `braintrust-experiment.json` | braintrust 4.0.0 experiment records: a root span per case with a `Factuality` score, and a child LLM span that is not a case. |
| `*.config.json` | One `dailies/single-config/v1` configuration per file. |

These result files were written by hand from each platform's published type
definitions and serializers. They were not captured from real runs, and no
real candidate or evaluator produced them. A `promote` here says only that
the authored results satisfy the authored policy.

From the repository root after `npm ci && npm run build`:

```sh
node dist/cli.js --config fixtures/examples/imported/promptfoo.config.json
node dist/cli.js --config fixtures/examples/imported/deepeval.config.json
node dist/cli.js --config fixtures/examples/imported/braintrust.config.json
```

Each run promotes: five of six cases pass, with one regression and two
improvements against the baseline. Reports go to `dailies-out/<platform>/`
inside this directory. After editing a result file, re-pin its digest with
`node dist/cli.js digest --config fixtures/examples/imported/<platform>.config.json`.
