"""A throwaway Postgres for the RMP fix's database tests (the `pg` fixture lives in conftest.py).

Set TEST_POSTGRES_DSN to a database on a server where the user may CREATE DATABASE; each test gets a fresh
database with migration 002 (the scheduling tables) and drops it afterwards. CI sets it (python-tests'
Postgres service). Without it the tests skip locally, and fail in CI so they can't silently not run.
"""
import os
import uuid
from pathlib import Path

import pytest

MIGRATIONS = Path(__file__).resolve().parents[3] / "server" / "database" / "migrations"


def fresh_database(monkeypatch):
    """Yields a connection to a new database with 002 applied; USC_DB_* point the loaders at it."""
    dsn = os.environ.get("TEST_POSTGRES_DSN")
    if not dsn:
        if os.environ.get("CI"):
            pytest.fail("TEST_POSTGRES_DSN is not set in CI: the RMP fix's database tests would silently not run")
        pytest.skip("set TEST_POSTGRES_DSN to run the RMP fix's database tests")
    import psycopg2
    from psycopg2.extensions import parse_dsn
    params = parse_dsn(dsn)
    admin = psycopg2.connect(dsn)
    admin.autocommit = True
    name = f"rmp_gate_test_{uuid.uuid4().hex[:10]}"
    admin.cursor().execute(f"CREATE DATABASE {name}")
    conn = psycopg2.connect(**{**params, "dbname": name})
    with conn.cursor() as cur:
        cur.execute((MIGRATIONS / "002_scheduling_schema.sql").read_text())
    conn.commit()
    for var, key, default in (("USC_DB_HOST", "host", "localhost"), ("USC_DB_PORT", "port", "5432"),
                              ("USC_DB_USER", "user", ""), ("USC_DB_PASSWORD", "password", "")):
        monkeypatch.setenv(var, str(params.get(key) or default))
    monkeypatch.setenv("USC_DB_NAME", name)
    try:
        yield conn
    finally:
        conn.close()
        admin.cursor().execute(f"DROP DATABASE IF EXISTS {name}")
        admin.close()


def apply_003(conn):
    with conn.cursor() as cur:
        cur.execute((MIGRATIONS / "003_rmp_match.sql").read_text())
    conn.commit()


def sql(conn, query, params=()):
    """Run one statement and commit; returns the rows, if any."""
    with conn.cursor() as cur:
        cur.execute(query, params)
        rows = cur.fetchall() if cur.description else None
    conn.commit()
    return rows
