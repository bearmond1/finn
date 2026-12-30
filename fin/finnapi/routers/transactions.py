"""Transactions API router."""

from __future__ import annotations

import json
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from finnapi.auth import UserOut, get_current_user
from finnapi.database import get_pool
from finnapi.models import (
    TransactionCreate,
    TransactionResponse,
    TransactionType,
    TransactionUpdate,
)

router = APIRouter(prefix="/transactions", tags=["transactions"])


def _map_row(row) -> TransactionResponse:
    d = dict(row)
    tags_raw = d.get("tags")
    if isinstance(tags_raw, str):
        try:
            d["tags"] = json.loads(tags_raw)
        except Exception:
            d["tags"] = []
    elif not tags_raw:
        d["tags"] = []

    attachments_raw = d.get("attachments")
    if isinstance(attachments_raw, str):
        try:
            d["attachments"] = json.loads(attachments_raw)
        except Exception:
            d["attachments"] = None

    return TransactionResponse(**d)


@router.get("", response_model=list[TransactionResponse])
async def list_transactions(
    account_id: Optional[uuid.UUID] = Query(None, description="Filter by account ID"),
    type: Optional[TransactionType] = Query(None, description="Filter by transaction type"),
    category_id: Optional[uuid.UUID] = Query(None, description="Filter by category ID"),
    from_date: Optional[date] = Query(None, description="Start date YYYY-MM-DD"),
    to_date: Optional[date] = Query(None, description="End date YYYY-MM-DD"),
    include_deleted: bool = Query(False, description="Include soft-deleted"),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    user: UserOut = Depends(get_current_user),
) -> list[TransactionResponse]:
    pool = await get_pool()
    conditions = ["user_id = $1"]
    params = [user.id]
    idx = 2

    if not include_deleted:
        conditions.append("is_deleted = FALSE")
    if account_id:
        conditions.append(f"(account_id = ${idx} OR to_account_id = ${idx})")
        params.append(account_id)
        idx += 1
    if type:
        conditions.append(f"type = ${idx}")
        params.append(type.value)
        idx += 1
    if category_id:
        conditions.append(f"category_id = ${idx}")
        params.append(category_id)
        idx += 1
    if from_date:
        conditions.append(f"date >= ${idx}")
        params.append(from_date)
        idx += 1
    if to_date:
        conditions.append(f"date <= ${idx}")
        params.append(to_date)
        idx += 1

    where = "WHERE " + " AND ".join(conditions)
    params.extend([limit, offset])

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
            LIMIT ${idx} OFFSET ${idx + 1}
            """,
            *params,
        )
        return [_map_row(r) for r in rows]


@router.post("", response_model=TransactionResponse, status_code=status.HTTP_201_CREATED)
async def create_transaction(
    req: TransactionCreate,
    user: UserOut = Depends(get_current_user),
) -> TransactionResponse:
    pool = await get_pool()
    txn_id = req.id or uuid.uuid4()

    now_local = datetime.now().astimezone()
    txn_date = req.date
    time_str = req.time or now_local.strftime("%H:%M:%S")
    offset = now_local.strftime("%z")
    tz_str = req.timezone or (f"{offset[:3]}:{offset[3:]}" if len(offset) == 5 else offset)

    if req.timestamp_unix is not None:
        timestamp_unix = req.timestamp_unix
    else:
        try:
            dt = datetime.fromisoformat(f"{txn_date.isoformat()}T{time_str}{tz_str}")
            timestamp_unix = int(dt.timestamp())
        except Exception:
            timestamp_unix = int(now_local.timestamp())

    tags_json = json.dumps(req.tags or [])
    attachments_json = json.dumps(req.attachments) if req.attachments else None

    async with pool.acquire() as conn:
        acc_currency = await conn.fetchval(
            "SELECT currency FROM accounts WHERE user_id = $1 AND id = $2",
            user.id,
            req.account_id,
        )
        if not acc_currency:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")
        if req.currency.upper() != acc_currency.upper():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Transaction currency '{req.currency.upper()}' must match account currency '{acc_currency.upper()}'.",
            )

        row = await conn.fetchrow(
            """
            INSERT INTO transactions (
                id, user_id, type, amount, currency, exchange_rate, converted_amount,
                account_id, to_account_id, category_id,
                date, time, timezone, timestamp_unix, payee, note,
                tags, attachments, location_name, latitude, longitude, recurring_id,
                created_at, updated_at, is_deleted
            )
            VALUES (
                $1, $2, $3, $4, $5, $6, $7,
                $8, $9, $10,
                $11, $12, $13, $14, $15, $16,
                $17::jsonb, $18::jsonb, $19, $20, $21, $22,
                CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, FALSE
            )
            RETURNING id, type, amount, currency, exchange_rate, converted_amount,
                      account_id, to_account_id, category_id,
                      date, time, timezone, timestamp_unix, payee, note,
                      tags, attachments, location_name, latitude, longitude, recurring_id,
                      created_at, updated_at, is_deleted
            """,
            txn_id,
            user.id,
            req.type.value,
            req.amount,
            acc_currency.upper(),
            Decimal("1"),
            req.amount,
            req.account_id,
            req.to_account_id,
            req.category_id,
            txn_date,
            time_str,
            tz_str,
            timestamp_unix,
            req.payee,
            req.note,
            tags_json,
            attachments_json,
            req.location_name,
            req.latitude,
            req.longitude,
            req.recurring_id,
        )
        return _map_row(row)


@router.get("/{txn_id}", response_model=TransactionResponse)
async def get_transaction(
    txn_id: uuid.UUID,
    user: UserOut = Depends(get_current_user),
) -> TransactionResponse:
    pool = await get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id, type, amount, currency, exchange_rate, converted_amount,
                   account_id, to_account_id, category_id,
                   date, time, timezone, timestamp_unix, payee, note,
                   tags, attachments, location_name, latitude, longitude, recurring_id,
                   created_at, updated_at, is_deleted
            FROM transactions
            WHERE user_id = $1 AND id = $2
            """,
            user.id,
            txn_id,
        )
        if not row:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found"
            )
        return _map_row(row)


@router.patch("/{txn_id}", response_model=TransactionResponse)
async def update_transaction(
    txn_id: uuid.UUID,
    req: TransactionUpdate,
    user: UserOut = Depends(get_current_user),
) -> TransactionResponse:
    pool = await get_pool()

    async with pool.acquire() as conn:
        current_txn = await conn.fetchrow(
            "SELECT account_id, currency FROM transactions WHERE user_id = $1 AND id = $2",
            user.id,
            txn_id,
        )
        if not current_txn:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found"
            )

        target_acc_id = req.account_id or current_txn["account_id"]
        target_currency = (req.currency or current_txn["currency"]).upper()

        acc_currency = await conn.fetchval(
            "SELECT currency FROM accounts WHERE user_id = $1 AND id = $2",
            user.id,
            target_acc_id,
        )
        if not acc_currency:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")
        if target_currency != acc_currency.upper():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Transaction currency '{target_currency}' must match account currency '{acc_currency.upper()}'.",
            )

    updates = []
    params = [user.id, txn_id]
    idx = 3

    if req.type is not None:
        updates.append(f"type = ${idx}")
        params.append(req.type.value)
        idx += 1
    if req.amount is not None:
        updates.append(f"amount = ${idx}")
        params.append(req.amount)
        idx += 1
        updates.append(f"converted_amount = ${idx}")
        params.append(req.amount)
        idx += 1
        updates.append("exchange_rate = 1")
    if req.currency is not None:
        updates.append(f"currency = ${idx}")
        params.append(req.currency.upper())
        idx += 1
    if req.account_id is not None:
        updates.append(f"account_id = ${idx}")
        params.append(req.account_id)
        idx += 1
    if req.to_account_id is not None:
        updates.append(f"to_account_id = ${idx}")
        params.append(req.to_account_id)
        idx += 1
    if req.category_id is not None:
        updates.append(f"category_id = ${idx}")
        params.append(req.category_id)
        idx += 1
    if req.date is not None:
        updates.append(f"date = ${idx}")
        params.append(req.date)
        idx += 1
    if req.time is not None:
        updates.append(f"time = ${idx}")
        params.append(req.time)
        idx += 1
    if req.timezone is not None:
        updates.append(f"timezone = ${idx}")
        params.append(req.timezone)
        idx += 1
    if req.payee is not None:
        updates.append(f"payee = ${idx}")
        params.append(req.payee)
        idx += 1
    if req.note is not None:
        updates.append(f"note = ${idx}")
        params.append(req.note)
        idx += 1
    if req.tags is not None:
        updates.append(f"tags = ${idx}::jsonb")
        params.append(json.dumps(req.tags))
        idx += 1
    if req.attachments is not None:
        updates.append(f"attachments = ${idx}::jsonb")
        params.append(json.dumps(req.attachments))
        idx += 1
    if req.location_name is not None:
        updates.append(f"location_name = ${idx}")
        params.append(req.location_name)
        idx += 1
    if req.latitude is not None:
        updates.append(f"latitude = ${idx}")
        params.append(req.latitude)
        idx += 1
    if req.longitude is not None:
        updates.append(f"longitude = ${idx}")
        params.append(req.longitude)
        idx += 1
    if req.recurring_id is not None:
        updates.append(f"recurring_id = ${idx}")
        params.append(req.recurring_id)
        idx += 1
    if req.is_deleted is not None:
        updates.append(f"is_deleted = ${idx}")
        params.append(req.is_deleted)
        idx += 1

    updates.append("updated_at = CURRENT_TIMESTAMP")

    async with pool.acquire() as conn:
        res = await conn.execute(
            f"UPDATE transactions SET {', '.join(updates)} WHERE user_id = $1 AND id = $2",
            *params,
        )
        if res == "UPDATE 0":
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found"
            )

    return await get_transaction(txn_id, user)


@router.delete("/{txn_id}", response_model=TransactionResponse)
async def delete_transaction(
    txn_id: uuid.UUID,
    user: UserOut = Depends(get_current_user),
) -> TransactionResponse:
    pool = await get_pool()
    async with pool.acquire() as conn:
        res = await conn.execute(
            "UPDATE transactions SET is_deleted = TRUE, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND id = $2",
            user.id,
            txn_id,
        )
        if res == "UPDATE 0":
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Transaction not found"
            )

    return await get_transaction(txn_id, user)
