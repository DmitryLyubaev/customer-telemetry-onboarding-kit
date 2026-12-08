const assert = require("node:assert/strict");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");
const { inspect, runCheck } = require("../dist/readiness.js");

const run = { runId: "current-run", jobId: "current-job" };
const names = {
  apiService: "sample-api",
  apiSpan: "jobs.submit",
  workerService: "sample-worker",
  workerSpan: "jobs.process",
};
const trace = "a".repeat(32);
const apiId = "1".repeat(16);
const workerId = "2".repeat(16);
const attribute = (key, stringValue) => ({ key, value: { stringValue } });

function line(role, options = {}) {
  const api = role === "api";
  return JSON.stringify({
    resourceSpans: [{
      resource: { attributes: [attribute("service.name", api ? names.apiService : names.workerService)] },
      scopeSpans: [{ spans: [{
        name: api ? names.apiSpan : names.workerSpan,
        traceId: options.traceId ?? trace,
        spanId: api ? apiId : workerId,
        parentSpanId: options.parentSpanId ?? (api ? "" : apiId),
        attributes: [
          attribute("readiness.run_id", options.runId ?? run.runId),
          attribute("readiness.job_id", options.jobId ?? run.jobId),
        ],
        events: !api && options.completed !== false ? [{ name: "job.completed" }] : [],
      }] }],
    }],
  }) + "\n";
}

test("accepts a completed child span even when it arrives before the API span", () => {
  assert.deepEqual(inspect(line("worker") + line("api"), run, names), {
    code: "ready", apiSeen: true, workerSeen: true, sameTrace: true, parentMatches: true, completed: true,
  });
});

test("rejects a completed job across two traces", () => {
  const result = inspect(line("api") + line("worker", { traceId: "b".repeat(32), parentSpanId: "" }), run, names);
  assert.equal(result.code, "split_trace");
  assert.equal(result.completed, true);
});

test("rejects matching trace IDs with the wrong parent", () => {
  assert.equal(inspect(line("api") + line("worker", { parentSpanId: "3".repeat(16) }), run, names).code, "wrong_parent");
});

test("requires the current run ID, job ID and completion event", () => {
  const unrelated = line("worker", { runId: "previous-run" }) + line("worker", { jobId: "other-job" });
  assert.equal(inspect(line("api") + unrelated, run, names).code, "missing_worker_span");
  assert.equal(inspect(unrelated + line("worker"), run, names).code, "missing_api_span");
  assert.equal(inspect(line("api") + unrelated + line("worker", { completed: false }), run, names).code, "missing_completion");
});

test("ignores a partial final line and duplicate exports of the same span", () => {
  assert.equal(inspect(line("api") + line("api") + line("worker").slice(0, -10), run, names).code, "missing_worker_span");
  assert.equal(inspect(line("api") + line("worker") + line("worker"), run, names).code, "ready");
});

test("submits once and times out when the file contains only a previous passing run", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "telemetry-readiness-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const spansFile = join(directory, "traces.jsonl");
  await writeFile(spansFile, line("api") + line("worker"));
  const received = [];
  const server = createServer(async (request, response) => {
    let data = "";
    for await (const chunk of request) data += chunk;
    received.push(JSON.parse(data).run_id);
    response.writeHead(202, { "Content-Type": "application/json" }).end(JSON.stringify({ job_id: run.jobId }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const result = await runCheck({
    ...names, submitUrl: "http://127.0.0.1:" + server.address().port,
    spansFile, timeoutMs: 600,
  });
  assert.equal(result.code, "missing_api_span");
  assert.equal(result.httpStatus, 202);
  assert.equal(received.length, 1);
  assert.match(received[0], /^[0-9a-f-]{36}$/);
  assert.notEqual(received[0], run.runId);
});
