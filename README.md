# Customer Telemetry Onboarding Kit

One synthetic job shows whether a support team can follow work from HTTP acceptance to completion. The same job path returns HTTP 202 in the broken and fixed runs. With propagation disabled, the readiness action finds a completed worker span on a separate trace and fails the check.

The local sample uses FastAPI and a separate Python worker, a SQLite queue, and real OpenTelemetry spans. The Collector writes newline-delimited OTLP JSON to the runner. The bundled Node.js 24 action submits a job, verifies the exported evidence, and writes a GitHub Actions summary.

## Run the walkthrough

Use Node.js 24 and Docker with Compose v2 or later. From the checkout root in a POSIX shell, build the action and start the broken sample.

```sh
npm ci
npm test
mkdir -p .telemetry
DEMO_DROP_TRACE_CONTEXT=1 docker compose up -d --build --wait
npm run probe
```

The last command should exit with code 1 and report `split_trace`, HTTP 202, both spans observed, and completion observed.

Enable propagation, then submit a second job. This recreates the API while retaining the previous run's spans in the same file.

```sh
DEMO_DROP_TRACE_CONTEXT=0 docker compose up -d --wait api
npm run probe
```

The second invocation should exit with code 0 and report `ready`, HTTP 202, a shared trace, matching parent ID, and completion. The workflow asserts both outcomes and keeps the overall CI run green when both are observed.

On Windows with Docker in WSL, run the broken case from the checkout root in PowerShell.

```powershell
npm.cmd ci
npm.cmd test
New-Item -ItemType Directory -Force .telemetry
wsl.exe env DEMO_DROP_TRACE_CONTEXT=1 docker compose up -d --build --wait
npm.cmd run probe
```

After the probe exits with code 1 and reports `split_trace`, enable propagation and run the probe again.

```powershell
wsl.exe env DEMO_DROP_TRACE_CONTEXT=0 docker compose up -d --wait api
npm.cmd run probe
```

The fixed probe should exit with code 0 and report `ready`.

Run `docker compose down --volumes` (or `wsl.exe docker compose down --volumes`) to stop the sample and remove its disposable job database. The ignored `.telemetry/traces.jsonl` file can be removed once the Collector has stopped.

See the [customer guide](docs/customer-guide.md) for action inputs, integration requirements, and first-run troubleshooting.
