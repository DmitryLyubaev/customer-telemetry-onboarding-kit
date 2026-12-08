"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const promises_1 = require("node:fs/promises");
const node_util_1 = require("node:util");
const readiness_js_1 = require("./readiness.js");
const defaults = {
    "submit-url": "http://127.0.0.1:18042/jobs",
    "spans-file": ".telemetry/traces.jsonl",
    "api-service": "sample-api",
    "api-span": "jobs.submit",
    "worker-service": "sample-worker",
    "worker-span": "jobs.process",
    "timeout-seconds": "15",
};
const inputNames = Object.keys(defaults);
function settings() {
    const options = Object.fromEntries(inputNames.map(name => [name, { type: "string" }]));
    const { values } = (0, node_util_1.parseArgs)({ options });
    const value = (name) => values[name]?.trim() || process.env["INPUT_" + name.toUpperCase()]?.trim() || defaults[name];
    const seconds = Number(value("timeout-seconds"));
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 120) {
        throw new Error("Set timeout-seconds to an integer from 1 to 120.");
    }
    const submitUrl = URL.parse(value("submit-url"));
    if (!submitUrl || !["http:", "https:"].includes(submitUrl.protocol) || submitUrl.username || submitUrl.password) {
        throw new Error("Set submit-url to an HTTP or HTTPS job URL without embedded credentials.");
    }
    const apiService = value("api-service");
    const workerService = value("worker-service");
    if (apiService === workerService)
        throw new Error("Set distinct API and worker service names.");
    return {
        submitUrl: submitUrl.href,
        spansFile: value("spans-file"),
        apiService,
        apiSpan: value("api-span"),
        workerService,
        workerSpan: value("worker-span"),
        timeoutMs: seconds * 1000,
    };
}
const explanations = {
    ready: "The worker completed the current job on the API trace.",
    split_trace: "Both services recorded the completed job, but their trace IDs differ.",
    wrong_parent: "The worker shares the API trace but its parent is not the API span.",
    ambiguous_spans: "More than one matching API or worker span was exported.",
    missing_api_span: "No matching API span arrived before the deadline.",
    missing_worker_span: "No matching worker span arrived before the deadline.",
    missing_completion: "The worker span lacks the job.completed event.",
    trace_file_error: "The trace file could not be read as newline-delimited OTLP JSON.",
    submit_timeout: "The job submission timed out.",
    submit_unavailable: "The job endpoint could not be reached.",
    unexpected_http_status: "The job endpoint did not return HTTP 202.",
    invalid_job_response: "The HTTP 202 response did not contain a valid job_id.",
};
async function report(result) {
    const outputs = {
        decision: result.code,
        "http-status": result.httpStatus?.toString() ?? "",
        "api-seen": result.apiSeen,
        "worker-seen": result.workerSeen,
        "same-trace": result.sameTrace,
        "parent-matches": result.parentMatches,
        completed: result.completed,
    };
    const rows = Object.entries(outputs).map(([key, value]) => `| ${key} | ${value === "" ? "Unavailable" : value} |`);
    const heading = result.code === "ready" ? "PASS" : "FAIL";
    const summary = [
        `## Telemetry readiness - ${heading}`, "", explanations[result.code], "",
        "| Check | Result |", "| --- | --- |", ...rows, "",
    ].join("\n") + "\n";
    process.stdout.write(summary);
    const { GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
    if (GITHUB_OUTPUT) {
        await (0, promises_1.appendFile)(GITHUB_OUTPUT, Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join(""));
    }
    if (GITHUB_STEP_SUMMARY)
        await (0, promises_1.appendFile)(GITHUB_STEP_SUMMARY, summary);
    if (result.code !== "ready")
        process.exitCode = 1;
}
async function main() {
    let config;
    try {
        config = settings();
    }
    catch (error) {
        console.error(error instanceof Error ? error.message : "Invalid probe configuration.");
        process.exitCode = 1;
        return;
    }
    await report(await (0, readiness_js_1.runCheck)(config));
}
main().catch(() => {
    console.error("Could not write the telemetry readiness result.");
    process.exitCode = 1;
});
