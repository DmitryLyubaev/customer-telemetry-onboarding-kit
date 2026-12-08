import json
from contextlib import closing
from time import sleep

from opentelemetry.context import Context
from opentelemetry.trace import SpanKind
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator

from database import connect
from tracing import configure_tracer, job_attributes


def main():
    tracer = configure_tracer("sample-worker")
    propagator = TraceContextTextMapPropagator()
    with closing(connect()) as db:
        while True:
            # Compose runs one worker for this sample queue.
            job = db.execute(
                "SELECT job_id, run_id, trace_context FROM jobs WHERE result IS NULL ORDER BY rowid LIMIT 1"
            ).fetchone()
            if job is None:
                sleep(0.1)
                continue

            job_id, run_id, carrier = job
            parent = propagator.extract(json.loads(carrier), context=Context())
            with tracer.start_as_current_span(
                "jobs.process",
                context=parent,
                kind=SpanKind.CONSUMER,
                attributes=job_attributes(run_id, job_id),
            ) as span:
                with db:
                    db.execute("UPDATE jobs SET result = ? WHERE job_id = ?", ("sample-ready", job_id))
                span.add_event("job.completed")


if __name__ == "__main__":
    main()
