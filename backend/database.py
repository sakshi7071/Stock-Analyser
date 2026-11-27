from __future__ import annotations

import os
import sqlite3
from collections.abc import Generator
from pathlib import Path

from fastapi import Request
from sqlalchemy import URL, create_engine, event
from sqlalchemy.engine import Engine, make_url
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker


class Base(DeclarativeBase):
    pass


def build_engine(database_url: str | URL | None = None) -> Engine:
    if database_url is None:
        configured_url = os.getenv("DATABASE_URL")
        if configured_url:
            database_url = configured_url
        else:
            database_path = Path(__file__).resolve().with_name("stockanalyzer.db")
            database_url = URL.create("sqlite", database=str(database_path))

    parsed_url = make_url(database_url) if isinstance(database_url, str) else database_url
    is_sqlite = parsed_url.get_backend_name() == "sqlite"
    if is_sqlite:
        sqlite_path = parsed_url.database
        if (
            sqlite_path
            and sqlite_path != ":memory:"
            and parsed_url.query.get("mode") != "memory"
        ):
            if sqlite_path.startswith("file:"):
                sqlite_path = sqlite_path[len("file:"):]
            Path(sqlite_path).expanduser().parent.mkdir(parents=True, exist_ok=True)

    engine = create_engine(
        database_url,
        connect_args={"check_same_thread": False, "timeout": 30} if is_sqlite else {},
        pool_pre_ping=True,
    )

    if is_sqlite:
        @event.listens_for(engine, "connect")
        def set_sqlite_pragmas(connection: sqlite3.Connection, record: object) -> None:
            cursor = connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA busy_timeout=30000")
            cursor.close()

    return engine


def get_db(request: Request) -> Generator[Session, None, None]:
    session_factory: sessionmaker[Session] = request.app.state.session_factory
    session = session_factory()
    try:
        yield session
    finally:
        session.close()
