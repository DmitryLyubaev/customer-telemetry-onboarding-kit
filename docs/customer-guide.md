# Run your first telemetry readiness check

## Install the check

Start your test API, worker, and OpenTelemetry Collector in the same GitHub Actions job. Use a dedicated test flow and a small, uncompressed Collector file export readable from the runner. The [sample Collector configuration](../collector.yml) writes newline-delimited OTLP JSON. The check uses that local file as its trace source.

For the included sample, check out the repository and use the action from its root. From another repository, use `DmitryLyubaev/customer-telemetry-onboarding-kit@<approved-commit-sha>` where the workflow can access the action repository. Set the inputs to match your test setup.

```yaml
- name: Check telemetry readiness
  uses: ./
  with:
    submit-url: http://127.0.0.1:18042/jobs
    spans-file: .telemetry/traces.jsonl
    api-service: sample-api
    api-span: jobs.submit
    worker-service: sample-worker
    worker-span: jobs.process
    timeout-seconds: '15'
```

## Verify the first run

The action sends one JSON request with a generated `run_id`. The API accepts it with HTTP 202 and returns a string `job_id`. Both services place those values on their spans as the string attributes `readiness.run_id` and `readiness.job_id`. The API injects W3C trace context into the queued job and the worker extracts it as the parent context for its processing span. The worker adds `job.completed` after it saves the result.

Open the workflow summary and confirm **PASS**, HTTP 202, both spans observed, a shared trace, matching parent, and completion. The action correlates the run and job IDs on both spans, so a previous passing run in the trace file cannot satisfy the check.

## Investigate missing or disconnected evidence

| Summary decision | Check next |
| --- | --- |
| `missing_api_span` | First check that the trace file exists on the runner at the configured `spans-file` path. If it is missing, check the Collector's file exporter path and volume mount. If it exists, check that the Collector receives and flushes the API spans, sampling includes the probe, and the span has the expected service, name and correlation attributes. |
| `missing_worker_span` | Check that the worker consumed the job, carried both correlation attributes, and sent its span to the same Collector output. |
| `split_trace` or `wrong_parent` | Check that the queue message retains `traceparent` and the worker uses the extracted context when creating the processing span. |
| `missing_completion` | Check whether processing reached the persisted result and emitted `job.completed` before the span closed. |
| `trace_file_error` | Check the runner's file path and read access. Use uncompressed OTLP JSON with one complete batch per line. |

For a submission failure, verify that the test endpoint is reachable from the runner and returns the expected 202 response. CI summaries show diagnostics and evidence flags. Keep raw trace exports in the test environment.
