"""Export API router for CSV, JSON, and Parquet downloads."""

from __future__ import annotations

import csv
import io
import json
import tempfile
from datetime import date
from pathlib import Path
from typing import Optional

import duckdb
from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse, Response, StreamingResponse

from finnapi.auth import UserOut, get_current_user
from finnapi.database import get_pool

router = APIRouter(prefix="/export", tags=["export"])


async def _fetch_export_rows(
    user_id,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
):
    pool = await get_pool()
    conditions = ["user_id = $1", "is_deleted = FALSE"]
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
                   tags, attachments, location_name, latitude, longitude,
                   created_at, updated_at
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
    rows = await _fetch_export_rows(user.id, from_date, to_date)
    result = []
    for r in rows:
        d = dict(r)
        d["id"] = str(d["id"])
        d["account_id"] = str(d["account_id"])
        if d.get("to_account_id"):
            d["to_account_id"] = str(d["to_account_id"])
        if d.get("category_id"):
            d["category_id"] = str(d["category_id"])
        d["amount"] = str(d["amount"])
        d["exchange_rate"] = str(d["exchange_rate"])
        d["converted_amount"] = str(d["converted_amount"])
        d["date"] = d["date"].isoformat() if d.get("date") else None
        d["created_at"] = d["created_at"].isoformat() if d.get("created_at") else None
        d["updated_at"] = d["updated_at"].isoformat() if d.get("updated_at") else None
        result.append(d)

    content = json.dumps(result, indent=2)
    return Response(
        content=content,
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="transactions.json"'},
    )


@router.get("/csv")
async def export_csv(
    from_date: Optional[date] = Query(None, description="Start date YYYY-MM-DD"),
    to_date: Optional[date] = Query(None, description="End date YYYY-MM-DD"),
    user: UserOut = Depends(get_current_user),
):
    rows = await _fetch_export_rows(user.id, from_date, to_date)
    output = io.StringIO()
    fieldnames = [
        "id",
        "type",
        "amount",
        "currency",
        "exchange_rate",
        "converted_amount",
        "account_id",
        "to_account_id",
        "category_id",
        "date",
        "time",
        "timezone",
        "timestamp_unix",
        "payee",
        "note",
        "tags",
        "attachments",
        "location_name",
        "latitude",
        "longitude",
        "created_at",
        "updated_at",
    ]
    writer = csv.DictWriter(output, fieldnames=fieldnames)
    writer.writeheader()

    for r in rows:
        d = dict(r)
        d["id"] = str(d["id"])
        d["account_id"] = str(d["account_id"])
        d["to_account_id"] = str(d["to_account_id"]) if d.get("to_account_id") else ""
        d["category_id"] = str(d["category_id"]) if d.get("category_id") else ""
        d["amount"] = str(d["amount"])
        d["exchange_rate"] = str(d["exchange_rate"])
        d["converted_amount"] = str(d["converted_amount"])
        d["date"] = d["date"].isoformat() if d.get("date") else ""
        d["created_at"] = d["created_at"].isoformat() if d.get("created_at") else ""
        d["updated_at"] = d["updated_at"].isoformat() if d.get("updated_at") else ""
        writer.writerow(d)

    output.seek(0)
    return StreamingResponse(
        iter([output.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="transactions.csv"'},
    )


@router.get("/parquet")
async def export_parquet(
    from_date: Optional[date] = Query(None, description="Start date YYYY-MM-DD"),
    to_date: Optional[date] = Query(None, description="End date YYYY-MM-DD"),
    user: UserOut = Depends(get_current_user),
):
    rows = await _fetch_export_rows(user.id, from_date, to_date)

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
            location_name VARCHAR, latitude DOUBLE, longitude DOUBLE,
            created_at TIMESTAMP, updated_at TIMESTAMP
        )
        """
    )

    for r in rows:
        con.execute(
            """
            INSERT INTO export_txns VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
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
                r["created_at"].replace(tzinfo=None),
                r["updated_at"].replace(tzinfo=None),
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
