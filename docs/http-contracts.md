# Candidate and HTTP judge wire contracts

Status: **CURRENT behavior** of the single format (`dailies/single-config/v1`).
This page describes what the code does today; it does not set product
intent. `PRODUCT.md` and the accepted ADRs do.

Dailies calls two things you own: the **candidate** (the AI change under
evaluation) and, unless you use exact match or Rubrist, an **HTTP judge**
(the evaluator that grades each candidate output). Both are called once per
input item, `concurrency` at a time, each call bounded by `timeoutMs` and
retried as described in [single-format.md](single-format.md#configuration-contract).

## Command candidate

```json
"candidate": { "type": "command", "template": "python generate.py --prompt {input}" }
```

- `{input}` is replaced with the item's `input`, single-quoted for a POSIX
  shell, and the template runs under `/bin/sh -c`.
- The output is standard output with one trailing newline removed.
- A non-zero exit is an `execution` failure. It is not retried, and it makes
  the item a candidate execution failure, which blocks the release
  (ADR-0005, row 2).
- A call that outlives `timeoutMs` is killed with `SIGKILL` and recorded as a
  `timeout`, which is retried. A timeout on the last attempt is an
  availability failure (see below).

## HTTP candidate

```json
"candidate": {
  "type": "http",
  "url": "http://localhost:8080/generate",
  "headers": { "authorization": "Bearer …" },
  "bodyTemplate": "{\"prompt\": {input}}"
}
```

Request: `POST url` with `content-type: application/json` plus any configured
`headers`. The body is `bodyTemplate` with `{input}` replaced by the
JSON-encoded input, quotes included, so `{"prompt": {input}}` sends
`{"prompt": "Where is my order?"}`.

Response: any 2xx status.

| Response body | Candidate output |
| --- | --- |
| JSON object with a string `output` | that string |
| JSON object whose `output` is not a string | protocol error: the run is inconclusive (ADR-0005, row 1) |
| any other JSON, or not JSON | the raw body text |

## HTTP judge

```json
"judge": { "type": "http", "url": "http://localhost:8081/judge", "headers": { "authorization": "Bearer …" } }
```

Request: `POST url` with `content-type: application/json` plus any configured
`headers`, and this body:

```json
{
  "input": "Where is my order?",
  "candidate_output": "Your order is in transit.",
  "baseline_output": "Your order shipped yesterday."
}
```

`baseline_output` is present only when the input item has one.

Response: any 2xx status with exactly this JSON object. Unknown keys are
rejected.

```json
{ "score": 0.92, "pass": true, "reason": "Answers the question with order status." }
```

| Field | Type | Meaning |
| --- | --- | --- |
| `pass` | boolean, required | The item's outcome. Only `pass` decides; Dailies applies your thresholds to it. |
| `score` | number, required | Recorded in the report for audit; it does not decide the outcome. |
| `reason` | string, optional | Shown for failing items in `report.md`. |

A judge cannot abstain over this contract; return `pass: false` with a
`reason` if it cannot grade an item.

Evidence from an HTTP judge is `self_reported`: Dailies cannot verify who
produced it or how. It is inadmissible unless `trustPolicy` lists
`self_reported` with a `selfReportedOverride.reason` (ADR-0001), and the
report keeps the class visible either way.

## Failure mapping

| What happened | Error kind | Retried | Effect on the decision after the last attempt |
| --- | --- | --- | --- |
| Timeout | `timeout` | yes | missing item (candidate under `product_failure`: blocks) |
| Connection refused, DNS, reset | `transport` | yes | missing item (candidate under `product_failure`: blocks) |
| HTTP 429 or 5xx | `http` | yes, honoring `Retry-After` up to 5 s | missing item (candidate under `product_failure`: blocks) |
| Other HTTP 4xx | `http` | no | candidate: blocks; judge: inconclusive |
| Non-zero command exit | `execution` | no | blocks |
| Response breaks the contract above | `protocol` | no | inconclusive |

The first three rows are availability failures (ADR-0012). A missing item's
true result is unknown, so the decision counts it both ways and decides only
if both agree; otherwise it is `inconclusive` with a work order naming the
items to rerun ([error-bounds-v1.md](error-bounds-v1.md)). Whether a
candidate availability failure is missing or blocks is the configuration's
`availability.candidate`; the default is `missing_evidence`.

"Blocks" and "inconclusive" are the ADR-0005 precedence rows as amended; the
report's "Decided by" line names the row that fired and its counts, and
`decisionBasis` records it. Every attempt is recorded in the item's attempt
ledger; under the votes error model, each vote has its own.

## Minimal judge

A judge you can start from, using only Node.js:

```js
// judge.mjs — node judge.mjs, then set judge.url to http://localhost:8081/judge
import { createServer } from 'node:http';

createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  let item;
  try {
    item = JSON.parse(body);
  } catch {
    res.writeHead(400).end('expected a JSON body');
    return;
  }
  const { input, candidate_output, baseline_output } = item;
  // Replace this rule with a call to your evaluator.
  const pass = baseline_output === undefined
    ? candidate_output.length > 0
    : candidate_output.trim() === baseline_output.trim();
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ score: pass ? 1 : 0, pass, ...(pass ? {} : { reason: `no match for ${JSON.stringify(input)}` }) }));
}).listen(8081);
```

Check a judge by hand before a run:

```sh
curl -s localhost:8081/judge -H 'content-type: application/json' \
  -d '{"input":"hi","candidate_output":"hello","baseline_output":"hello"}'
# {"score":1,"pass":true}
```
