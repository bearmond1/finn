"""Database connection and migration runner for fin."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import duckdb


def get_data_dir() -> Path:
    """Return the platform-appropriate data directory for finn."""
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
    else:
        base = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share"))
    return base / "finn"


def get_config_dir() -> Path:
    """Return the platform-appropriate config directory for finn."""
    if sys.platform == "win32":
        base = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
    return base / "finn"


def get_db_path() -> Path:
    """Return the path to finn.db, creating parent dirs as needed."""
    db_path = get_data_dir() / "finn.db"
    db_path.parent.mkdir(parents=True, exist_ok=True)
    return db_path


def get_rates_cache_path() -> Path:
    """Return the path to rates_cache.json."""
    return get_config_dir() / "rates_cache.json"


def get_connection() -> duckdb.DuckDBPyConnection:
    """Open (or create) the DuckDB database and run migrations."""
    db_path = get_db_path()
    conn = duckdb.connect(str(db_path))
    run_migrations(conn)
    return conn


def _split_sql_statements(sql: str) -> list[str]:
    """Split a SQL file into individual statements, stripping comment-only lines."""
    statements = []
    current: list[str] = []
    for line in sql.splitlines():
        stripped = line.strip()
        # Skip pure comment lines
        if stripped.startswith("--"):
            continue
        current.append(line)
        if stripped.endswith(";"):
            stmt = "\n".join(current).strip().rstrip(";").strip()
            if stmt:
                statements.append(stmt)
            current = []
    # Catch any trailing statement without semicolon
    remainder = "\n".join(current).strip().rstrip(";").strip()
    if remainder:
        statements.append(remainder)
    return statements


def run_migrations(conn: duckdb.DuckDBPyConnection) -> None:
    """Apply any unapplied SQL migrations in sorted order."""
    # Ensure schema_version exists first (bootstrap)
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS schema_version (
            version    INTEGER PRIMARY KEY,
            applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
        """
    )

    migrations_dir = Path(__file__).parent / "migrations"
    sql_files = sorted(migrations_dir.glob("*.sql"))

    for sql_file in sql_files:
        # Version is the leading digits in the filename, e.g. 001 -> 1
        version = int(sql_file.stem.split("_")[0])
        already_applied = conn.execute(
            "SELECT COUNT(*) FROM schema_version WHERE version = ?", [version]
        ).fetchone()[0]
        if already_applied:
            continue

        sql = sql_file.read_text(encoding="utf-8")
        for stmt in _split_sql_statements(sql):
            conn.execute(stmt)

        conn.execute(
            "INSERT INTO schema_version (version) VALUES (?)", [version]
        )
