import json
import os
from contextlib import asynccontextmanager, closing
from uuid import UUID, uuid4

from fastapi import FastAPI, status
from opentelemetry.trace import SpanKind
from opentelemetry.trace.propagation.tracecontext import TraceContextTextMapPropagator
from pydantic import BaseModel

from database import connect, initialize
from tracing import configure_tracer, job_attributes


@asynccontextmanager
async def lifespan(app: FastAPI):
    initialize()
    yield


app = FastAPI(
    lifespan=lifespan,
    telemetry={"tracing": False, "operation_spans": False, "metrics": False, "logs": False},
)
tracer = configure_tracer("sample-api")
propagator = TraceContextTextMapPropagator()
drop_context = os.getenv("DEMO_DROP_TRACE_CONTEXT") == "1"


class JobRequest(BaseModel):
    run_id: UUID


@app.get("/health")
def health():
    return {"status": "up"}


@app.post("/jobs", status_code=status.HTTP_202_ACCEPTED)
def submit(job: JobRequest):
    run_id, job_id = str(job.run_id), str(uuid4())
    with tracer.start_as_current_span(
        "jobs.submit", kind=SpanKind.SERVER, attributes=job_attributes(run_id, job_id)
    ) as span:
        carrier = {}
        if not drop_context:
            propagator.inject(carrier)
        with closing(connect()) as db, db:
            db.execute(
                "INSERT INTO jobs (job_id, run_id, trace_context) VALUES (?, ?, ?)",
                (job_id, run_id, json.dumps(carrier)),
            )
        span.set_attribute("http.response.status_code", 202)
    return {"job_id": job_id}
