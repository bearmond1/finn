"""Export API router for full JSON and Parquet downloads."""

from __future__ import annotations

import json
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Optional

import duckdb
from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse, Response

from finnapi.auth import UserOut, get_current_user
from finnapi.database import get_pool

router = APIRouter(prefix="/export", tags=["export"])

EXPORT_SCHEMA_VERSION = "finn-api-export-v2"


def _serialize_record(row) -> dict[str, Any]:
    res: dict[str, Any] = {}
    for k, v in dict(row).items():
        if isinstance(v, (datetime, date)):
            res[k] = v.isoformat()
        elif hasattr(v, "__str__") and type(v).__name__ in ("UUID", "Decimal"):
            res[k] = str(v)
        elif k in ("tags", "attachments") and isinstance(v, str):
            try:
                res[k] = json.loads(v)
            except Exception:
                res[k] = v
        else:
            res[k] = v
    return res


async def _fetch_transaction_rows(
    user_id,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
):
    pool = await get_pool()
    conditions = ["user_id = $1"]
    params = [user_id]
    idx = 2

    if from_date:
        conditions.append(f"date >= ${idx}")
        params.append(from_date)
        idx += 1
    if to_date:
        conditions.append(f"date <= ${idx}")
        params.append(to_date)
        idx += 1

    where = "WHERE " + " AND ".join(conditions)
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            f"""
            SELECT id, type, amount, currency, exchange_rate, converted_amount,
                   account_id, to_account_id, category_id,
                   date, time, timezone, timestamp_unix, payee, note,
                   tags, attachments, location_name, latitude, longitude, recurring_id,
                   created_at, updated_at, is_deleted
            FROM transactions
            {where}
            ORDER BY timestamp_unix DESC, created_at DESC
            """,
            *params,
        )
        return rows


@router.get("/json")
async def export_json(
    from_date: Optional[date] = Query(None, description="Start date YYYY-MM-DD"),
    to_date: Optional[date] = Query(None, description="End date YYYY-MM-DD"),
    user: UserOut = Depends(get_current_user),
):
    pool = await get_pool()
    txn_conditions = ["user_id = $1"]
    txn_params = [user.id]
    idx = 2
    if from_date:
        txn_conditions.append(f"date >= ${idx}")
        txn_params.append(from_date)
        idx += 1
    if to_date:
        txn_conditions.append(f"date <= ${idx}")
        txn_params.append(to_date)
        idx += 1
    txn_where = "WHERE " + " AND ".join(txn_conditions)

    async with pool.acquire() as conn:
        acct_rows = await conn.fetch(
            """
            SELECT id, name, type, currency, initial_balance, color, icon, note,
                   archived, created_at, updated_at
            FROM accounts
            WHERE user_id = $1
            ORDER BY created_at ASC
            """,
            user.id,
        )
        cat_rows = await conn.fetch(
            """
            SELECT id, name, parent_id, icon, color, kind, is_system, archived,
                   created_at, updated_at
            FROM categories
            WHERE user_id = $1
            ORDER BY created_at ASC
            """,
            user.id,
        )
        txn_rows = await conn.fetch(
            f"""
            SELECT id, type, amount, currency, exchange_rate, converted_amount,
                   account_id, to_account_id, category_id,
                   date, time, timezone, timestamp_unix, payee, note,
                   tags, attachments, location_name, latitude, longitude, recurring_id,
                   created_at, updated_at, is_deleted
            FROM transactions
            {txn_where}
            ORDER BY timestamp_unix DESC, created_at DESC
            """,
            *txn_params,
        )
        rec_rows = await conn.fetch(
            """
            SELECT id, series_id, type, amount, currency, account_id, to_account_id, category_id,
                   payee, note, frequency, interval_count, anchor_date, scheduled_time, timezone,
                   end_date, next_due_date, next_override_date, auto_submit, active,
                   created_at, updated_at
            FROM recurring_transactions
            WHERE user_id = $1
            ORDER BY created_at ASC
            """,
            user.id,
        )
        pred_rows = await conn.fetch(
            """
            SELECT id, source, field, predicted_value, corrected_value,
                   context_json, transaction_id, sms_suggestion_id, created_at
            FROM prediction_corrections
            WHERE user_id = $1
            ORDER BY created_at DESC
            """,
            user.id,
        )

    bundle = {
        "schema_version": EXPORT_SCHEMA_VERSION,
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "accounts": [_serialize_record(r) for r in acct_rows],
        "categories": [_serialize_record(r) for r in cat_rows],
        "transactions": [_serialize_record(r) for r in txn_rows],
        "recurring_transactions": [_serialize_record(r) for r in rec_rows],
        "prediction_corrections": [_serialize_record(r) for r in pred_rows],
    }

    content = json.dumps(bundle, indent=2)
    return Response(
        content=content,
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="finn-export.json"'},
    )


@router.get("/parquet")
async def export_parquet(
    from_date: Optional[date] = Query(None, description="Start date YYYY-MM-DD"),
    to_date: Optional[date] = Query(None, description="End date YYYY-MM-DD"),
    user: UserOut = Depends(get_current_user),
):
    rows = await _fetch_transaction_rows(user.id, from_date, to_date)

    # In-memory DuckDB table to generate standard Parquet
    con = duckdb.connect()
    con.execute(
        """
        CREATE TABLE export_txns (
            id VARCHAR, type VARCHAR, amount DECIMAL(18,6), currency VARCHAR,
            exchange_rate DECIMAL(18,6), converted_amount DECIMAL(18,6),
            account_id VARCHAR, to_account_id VARCHAR, category_id VARCHAR,
            date DATE, time VARCHAR, timezone VARCHAR, timestamp_unix BIGINT,
            payee VARCHAR, note VARCHAR, tags VARCHAR, attachments VARCHAR,
            location_name VARCHAR, latitude DOUBLE, longitude DOUBLE, recurring_id VARCHAR,
            created_at TIMESTAMP, updated_at TIMESTAMP, is_deleted BOOLEAN
        )
        """
    )

    for r in rows:
        con.execute(
            """
            INSERT INTO export_txns VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            )
            """,
            [
                str(r["id"]),
                r["type"],
                float(r["amount"]),
                r["currency"],
                float(r["exchange_rate"]),
                float(r["converted_amount"]),
                str(r["account_id"]),
                str(r["to_account_id"]) if r.get("to_account_id") else None,
                str(r["category_id"]) if r.get("category_id") else None,
                r["date"],
                r["time"],
                r["timezone"],
                r["timestamp_unix"],
                r["payee"],
                r["note"],
                str(r["tags"]),
                str(r["attachments"]) if r.get("attachments") else None,
                r["location_name"],
                r["latitude"],
                r["longitude"],
                str(r["recurring_id"]) if r.get("recurring_id") else None,
                r["created_at"].replace(tzinfo=None),
                r["updated_at"].replace(tzinfo=None),
                bool(r["is_deleted"]),
            ],
        )

    temp_file = tempfile.NamedTemporaryFile(suffix=".parquet", delete=False)
    temp_path = Path(temp_file.name)
    temp_file.close()

    con.execute(f"COPY export_txns TO '{temp_path.as_posix()}' (FORMAT PARQUET)")
    con.close()

    return FileResponse(
        path=temp_path,
        media_type="application/octet-stream",
        filename="transactions.parquet",
    )
