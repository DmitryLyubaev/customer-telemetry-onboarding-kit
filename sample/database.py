import os
import sqlite3
from contextlib import closing


def connect():
    return sqlite3.connect(os.environ["JOBS_DATABASE"], timeout=5)


def initialize():
    with closing(connect()) as db, db:
        db.execute("PRAGMA journal_mode = WAL")
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS jobs (
                job_id TEXT PRIMARY KEY,
                run_id TEXT NOT NULL,
                trace_context TEXT NOT NULL,
                result TEXT
            )
            """
        )
