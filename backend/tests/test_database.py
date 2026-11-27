from pathlib import Path

from sqlalchemy import URL

from backend.database import build_engine


def test_database_url_creates_missing_sqlite_parent_directory(
    tmp_path: Path,
    monkeypatch,
) -> None:
    database_path = tmp_path / "nested" / "stockanalyzer.sqlite"
    database_url = URL.create("sqlite", database=str(database_path))
    monkeypatch.setenv(
        "DATABASE_URL",
        database_url.render_as_string(hide_password=False),
    )

    engine = build_engine()
    try:
        assert database_path.parent.is_dir()
        with engine.connect() as connection:
            assert connection.exec_driver_sql("SELECT 1").scalar_one() == 1
        assert database_path.is_file()
    finally:
        engine.dispose()


def test_local_sqlite_default_path_is_unchanged(monkeypatch) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)

    engine = build_engine()
    try:
        expected_path = Path(__file__).resolve().parents[1] / "stockanalyzer.db"
        assert Path(engine.url.database) == expected_path
    finally:
        engine.dispose()
