"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.inspect = inspect;
exports.runCheck = runCheck;
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:fs/promises");
const promises_2 = require("node:timers/promises");
const empty = { apiSeen: false, workerSeen: false, sameTrace: false, parentMatches: false, completed: false };
const stringAttribute = (attributes, key) => attributes?.find(attribute => attribute.key === key)?.value?.stringValue;
const identity = (span) => span.traceId + ":" + span.spanId;
function inspect(content, job, names) {
    const lines = content.split("\n");
    lines.pop(); // The Collector ends every record with a newline. Ignore an in-progress write.
    const api = new Map();
    const worker = new Map();
    for (const line of lines) {
        if (!line.trim())
            continue;
        const batch = JSON.parse(line);
        for (const resource of batch.resourceSpans ?? []) {
            const service = stringAttribute(resource.resource?.attributes, "service.name");
            for (const scope of resource.scopeSpans ?? []) {
                for (const span of scope.spans ?? []) {
                    if (stringAttribute(span.attributes, "readiness.run_id") !== job.runId ||
                        stringAttribute(span.attributes, "readiness.job_id") !== job.jobId)
                        continue;
                    if (!/^(?!0{32}$)[0-9a-f]{32}$/i.test(span.traceId) ||
                        !/^(?!0{16}$)[0-9a-f]{16}$/i.test(span.spanId))
                        continue;
                    const normalized = {
                        ...span, traceId: span.traceId.toLowerCase(), spanId: span.spanId.toLowerCase(),
                        parentSpanId: span.parentSpanId?.toLowerCase(),
                    };
                    if (service === names.apiService && span.name === names.apiSpan) {
                        api.set(identity(normalized), normalized);
                    }
                    if (service === names.workerService && span.name === names.workerSpan) {
                        worker.set(identity(normalized), normalized);
                    }
                }
            }
        }
    }
    const apiSpan = api.values().next().value;
    const workerSpan = worker.values().next().value;
    const completed = workerSpan?.events?.some(event => event.name === "job.completed") ?? false;
    const details = { ...empty, apiSeen: !!apiSpan, workerSeen: !!workerSpan, completed };
    if (!apiSpan)
        return { ...details, code: "missing_api_span" };
    if (!workerSpan)
        return { ...details, code: "missing_worker_span" };
    if (api.size > 1 || worker.size > 1)
        return { ...details, code: "ambiguous_spans" };
    const sameTrace = apiSpan.traceId === workerSpan.traceId;
    const parentMatches = sameTrace && apiSpan.spanId !== workerSpan.spanId && apiSpan.spanId === workerSpan.parentSpanId;
    const observations = { ...details, sameTrace, parentMatches };
    if (!completed)
        return { ...observations, code: "missing_completion" };
    if (!sameTrace)
        return { ...observations, code: "split_trace" };
    if (!parentMatches)
        return { ...observations, code: "wrong_parent" };
    return { ...observations, code: "ready" };
}
async function runCheck(settings) {
    const runId = (0, node_crypto_1.randomUUID)();
    const deadline = performance.now() + settings.timeoutMs;
    const signal = AbortSignal.timeout(settings.timeoutMs);
    let httpStatus;
    let jobId;
    try {
        const response = await fetch(settings.submitUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ run_id: runId }),
            redirect: "error",
            signal,
        });
        httpStatus = response.status;
        if (httpStatus !== 202) {
            await response.body?.cancel();
            return { ...empty, httpStatus, code: "unexpected_http_status" };
        }
        const body = await response.json();
        if (!body || typeof body !== "object" || !("job_id" in body) ||
            typeof body.job_id !== "string" || !body.job_id.trim()) {
            return { ...empty, httpStatus, code: "invalid_job_response" };
        }
        jobId = body.job_id;
    }
    catch {
        const code = signal.aborted ? "submit_timeout" : httpStatus === 202 ? "invalid_job_response" : "submit_unavailable";
        return { ...empty, httpStatus, code };
    }
    let evidence = { ...empty, code: "missing_api_span" };
    while (true) {
        try {
            const content = await (0, promises_1.readFile)(settings.spansFile, { encoding: "utf8" });
            evidence = inspect(content, { runId, jobId }, settings);
        }
        catch (error) {
            if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) {
                return { ...empty, httpStatus, code: "trace_file_error" };
            }
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0 || ["ready", "split_trace", "wrong_parent", "ambiguous_spans"].includes(evidence.code)) {
            return { ...evidence, httpStatus };
        }
        await (0, promises_2.setTimeout)(Math.min(150, remaining));
    }
}
