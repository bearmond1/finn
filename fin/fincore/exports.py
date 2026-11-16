"""Export transactions to CSV, JSON, and Parquet via DuckDB COPY."""
from __future__ import annotations

from pathlib import Path

import duckdb


def export_csv(conn: duckdb.DuckDBPyConnection, output: Path) -> int:
    """Export non-deleted transactions to CSV. Returns row count."""
    output.parent.mkdir(parents=True, exist_ok=True)
    result = conn.execute(
        "SELECT COUNT(*) FROM transactions WHERE is_deleted = FALSE"
    ).fetchone()
    count = result[0] if result else 0
    if count == 0:
        output.write_text(
            "id,type,amount,currency,exchange_rate,converted_amount,"
            "account_id,to_account_id,category_id,date,time,timezone,timestamp_unix,"
            "payee,note,tags,attachments,location_name,latitude,longitude,"
            "created_at,updated_at\n",
            encoding="utf-8",
        )
        return 0

    conn.execute(
        f"""
        COPY (
            SELECT id, type, amount, currency, exchange_rate, converted_amount,
                   account_id, to_account_id, category_id,
                   date, time, timezone, timestamp_unix,
                   payee, note, tags, attachments, location_name, latitude, longitude,
                   created_at, updated_at
            FROM transactions
            WHERE is_deleted = FALSE
            ORDER BY timestamp_unix DESC, created_at DESC
        ) TO '{output.as_posix()}' (FORMAT CSV, HEADER TRUE)
        """
    )
    return count


def export_json(conn: duckdb.DuckDBPyConnection, output: Path) -> int:
    """Export non-deleted transactions to JSON array. Returns row count."""
    output.parent.mkdir(parents=True, exist_ok=True)
    result = conn.execute(
        "SELECT COUNT(*) FROM transactions WHERE is_deleted = FALSE"
    ).fetchone()
    count = result[0] if result else 0

    conn.execute(
        f"""
        COPY (
            SELECT id, type, amount, currency, exchange_rate, converted_amount,
                   account_id, to_account_id, category_id,
                   date, time, timezone, timestamp_unix,
                   payee, note, tags, attachments, location_name, latitude, longitude,
                   created_at, updated_at
            FROM transactions
            WHERE is_deleted = FALSE
            ORDER BY timestamp_unix DESC, created_at DESC
        ) TO '{output.as_posix()}' (FORMAT JSON, ARRAY TRUE)
        """
    )
    return count


def export_parquet(conn: duckdb.DuckDBPyConnection, output: Path) -> int:
    """Export non-deleted transactions to Parquet. Returns row count."""
    output.parent.mkdir(parents=True, exist_ok=True)
    result = conn.execute(
        "SELECT COUNT(*) FROM transactions WHERE is_deleted = FALSE"
    ).fetchone()
    count = result[0] if result else 0

    conn.execute(
        f"""
        COPY (
            SELECT id, type, amount, currency, exchange_rate, converted_amount,
                   account_id, to_account_id, category_id,
                   date, time, timezone, timestamp_unix,
                   payee, note, tags, attachments, location_name, latitude, longitude,
                   created_at, updated_at
            FROM transactions
            WHERE is_deleted = FALSE
            ORDER BY timestamp_unix DESC, created_at DESC
        ) TO '{output.as_posix()}' (FORMAT PARQUET)
        """
    )
    return count
