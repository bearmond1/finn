"""Cloud Sync router implementing single-active-device push/pull protocol."""

from __future__ import annotations

import json
from datetime import date, datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status

from finnapi.auth import UserOut, get_current_user
from finnapi.database import get_pool
from finnapi.models import (
    SyncPullRequest,
    SyncPullResponse,
    SyncPushRequest,
    SyncPushResponse,
    SyncStatusResponse,
)

router = APIRouter(prefix="/sync", tags=["sync"])


@router.get("/status", response_model=SyncStatusResponse)
async def get_sync_status(
    device_id: str,
    user: UserOut = Depends(get_current_user),
) -> SyncStatusResponse:
    pool = await get_pool()
    async with pool.acquire() as conn:
        state = await conn.fetchrow(
            "SELECT last_push_device_id, last_push_at FROM sync_state WHERE user_id = $1",
            user.id,
        )
        dev = await conn.fetchrow(
            "SELECT device_id FROM devices WHERE user_id = $1 AND device_id = $2",
            user.id,
            device_id,
        )
        return SyncStatusResponse(
            last_push_device_id=state["last_push_device_id"] if state else None,
            last_push_at=state["last_push_at"] if state else None,
            device_registered=bool(dev),
        )


@router.post("/push", response_model=SyncPushResponse)
async def sync_push(
    req: SyncPushRequest,
    user: UserOut = Depends(get_current_user),
) -> SyncPushResponse:
    pool = await get_pool()
    now_utc = datetime.now(timezone.utc)

    async with pool.acquire() as conn:
        async with conn.transaction():
            # 1. Conflict detection (FR-SYN-07)
            state = await conn.fetchrow(
                "SELECT last_push_device_id, last_push_at FROM sync_state WHERE user_id = $1 FOR UPDATE",
                user.id,
            )
            if state and state["last_push_device_id"] != req.device_id and not req.force:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        f"Conflict: server has changes from device '{state['last_push_device_id']}' "
                        f"pushed at {state['last_push_at'].isoformat()}. "
                        "Pull server changes first, or retry push with force=true to overwrite."
                    ),
                )

            # 2. Upsert Accounts
            for a in req.accounts:
                up_at = a.updated_at or now_utc
                await conn.execute(
                    """
                    INSERT INTO accounts (
                        id, user_id, name, type, currency, initial_balance,
                        color, icon, note, archived, created_at, updated_at
                    )
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
                    ON CONFLICT (user_id, id) DO UPDATE SET
                        name = EXCLUDED.name,
                        type = EXCLUDED.type,
                        currency = EXCLUDED.currency,
                        initial_balance = EXCLUDED.initial_balance,
                        color = EXCLUDED.color,
                        icon = EXCLUDED.icon,
                        note = EXCLUDED.note,
                        archived = EXCLUDED.archived,
                        updated_at = EXCLUDED.updated_at
                    WHERE accounts.updated_at <= EXCLUDED.updated_at
                    """,
                    a.id,
                    user.id,
                    a.name,
                    a.type,
                    a.currency.upper(),
                    a.initial_balance,
                    a.color,
                    a.icon,
                    a.note,
                    a.archived,
                    a.created_at,
                    up_at,
                )

            # 3. Upsert Categories
            for c in req.categories:
                up_at = c.updated_at or now_utc
                cr_at = c.created_at or now_utc
                await conn.execute(
                    """
                    INSERT INTO categories (
                        id, user_id, name, parent_id, icon, color, kind, is_system, archived,
                        created_at, updated_at
                    )
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
                    ON CONFLICT (user_id, id) DO UPDATE SET
                        name = EXCLUDED.name,
                        parent_id = EXCLUDED.parent_id,
                        icon = EXCLUDED.icon,
                        color = EXCLUDED.color,
                        kind = COALESCE(EXCLUDED.kind, categories.kind),
                        archived = EXCLUDED.archived,
                        updated_at = EXCLUDED.updated_at
                    WHERE categories.updated_at <= EXCLUDED.updated_at
                    """,
                    c.id,
                    user.id,
                    c.name,
                    c.parent_id,
                    c.icon,
                    c.color,
                    c.kind,
                    c.is_system,
                    c.archived,
                    cr_at,
                    up_at,
                )

            # 4. Upsert Transactions
            for t in req.transactions:
                tags_json = json.dumps(t.tags or [])
                attachments_json = json.dumps(t.attachments) if t.attachments else None
                await conn.execute(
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
                        $23, $24, $25
                    )
                    ON CONFLICT (user_id, id) DO UPDATE SET
                        type = EXCLUDED.type,
                        amount = EXCLUDED.amount,
                        currency = EXCLUDED.currency,
                        exchange_rate = EXCLUDED.exchange_rate,
                        converted_amount = EXCLUDED.converted_amount,
                        account_id = EXCLUDED.account_id,
                        to_account_id = EXCLUDED.to_account_id,
                        category_id = EXCLUDED.category_id,
                        date = EXCLUDED.date,
                        time = EXCLUDED.time,
                        timezone = EXCLUDED.timezone,
                        timestamp_unix = EXCLUDED.timestamp_unix,
                        payee = EXCLUDED.payee,
                        note = EXCLUDED.note,
                        tags = EXCLUDED.tags,
                        attachments = EXCLUDED.attachments,
                        location_name = EXCLUDED.location_name,
                        latitude = EXCLUDED.latitude,
                        longitude = EXCLUDED.longitude,
                        recurring_id = EXCLUDED.recurring_id,
                        updated_at = EXCLUDED.updated_at,
                        is_deleted = EXCLUDED.is_deleted
                    WHERE transactions.updated_at <= EXCLUDED.updated_at
                    """,
                    t.id,
                    user.id,
                    t.type,
                    t.amount,
                    t.currency.upper(),
                    t.exchange_rate,
                    t.converted_amount,
                    t.account_id,
                    t.to_account_id,
                    t.category_id,
                    t.date,
                    t.time,
                    t.timezone,
                    t.timestamp_unix,
                    t.payee,
                    t.note,
                    tags_json,
                    attachments_json,
                    t.location_name,
                    t.latitude,
                    t.longitude,
                    t.recurring_id,
                    t.created_at,
                    t.updated_at,
                    t.is_deleted,
                )

            # 5. Upsert Recurring Transactions
            for r in req.recurring_transactions:
                await conn.execute(
                    """
                    INSERT INTO recurring_transactions (
                        id, user_id, series_id, type, amount, currency,
                        account_id, to_account_id, category_id, payee, note,
                        frequency, interval_count, anchor_date, scheduled_time, timezone,
                        end_date, next_due_date, next_override_date, auto_submit, active,
                        created_at, updated_at
                    )
                    VALUES (
                        $1, $2, $3, $4, $5, $6,
                        $7, $8, $9, $10, $11,
                        $12, $13, $14, $15, $16,
                        $17, $18, $19, $20, $21,
                        $22, $23
                    )
                    ON CONFLICT (user_id, id) DO UPDATE SET
                        series_id = EXCLUDED.series_id,
                        type = EXCLUDED.type,
                        amount = EXCLUDED.amount,
                        currency = EXCLUDED.currency,
                        account_id = EXCLUDED.account_id,
                        to_account_id = EXCLUDED.to_account_id,
                        category_id = EXCLUDED.category_id,
                        payee = EXCLUDED.payee,
                        note = EXCLUDED.note,
                        frequency = EXCLUDED.frequency,
                        interval_count = EXCLUDED.interval_count,
                        anchor_date = EXCLUDED.anchor_date,
                        scheduled_time = EXCLUDED.scheduled_time,
                        timezone = EXCLUDED.timezone,
                        end_date = EXCLUDED.end_date,
                        next_due_date = EXCLUDED.next_due_date,
                        next_override_date = EXCLUDED.next_override_date,
                        auto_submit = EXCLUDED.auto_submit,
                        active = EXCLUDED.active,
                        updated_at = EXCLUDED.updated_at
                    WHERE recurring_transactions.updated_at <= EXCLUDED.updated_at
                    """,
                    r.id,
                    user.id,
                    r.series_id,
                    r.type,
                    r.amount,
                    r.currency.upper(),
                    r.account_id,
                    r.to_account_id,
                    r.category_id,
                    r.payee,
                    r.note,
                    r.frequency,
                    r.interval_count,
                    r.anchor_date,
                    r.scheduled_time,
                    r.timezone,
                    r.end_date,
                    r.next_due_date,
                    r.next_override_date,
                    r.auto_submit,
                    r.active,
                    r.created_at,
                    r.updated_at,
                )

            # 6. Upsert Prediction Corrections
            for p in req.prediction_corrections:
                await conn.execute(
                    """
                    INSERT INTO prediction_corrections (
                        id, user_id, source, field, predicted_value, corrected_value,
                        context_json, transaction_id, sms_suggestion_id, created_at
                    )
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                    ON CONFLICT (user_id, id) DO UPDATE SET
                        source = EXCLUDED.source,
                        field = EXCLUDED.field,
                        predicted_value = EXCLUDED.predicted_value,
                        corrected_value = EXCLUDED.corrected_value,
                        context_json = COALESCE(EXCLUDED.context_json, prediction_corrections.context_json),
                        transaction_id = COALESCE(EXCLUDED.transaction_id, prediction_corrections.transaction_id),
                        sms_suggestion_id = COALESCE(EXCLUDED.sms_suggestion_id, prediction_corrections.sms_suggestion_id),
                        created_at = EXCLUDED.created_at
                    WHERE prediction_corrections.created_at <= EXCLUDED.created_at
                    """,
                    p.id,
                    user.id,
                    p.source,
                    p.field,
                    p.predicted_value,
                    p.corrected_value,
                    p.context_json,
                    p.transaction_id,
                    p.sms_suggestion_id,
                    p.created_at,
                )

            # 7. Record device and sync_state
            await conn.execute(
                """
                INSERT INTO devices (device_id, user_id, last_push_at)
                VALUES ($1, $2, $3)
                ON CONFLICT (user_id, device_id) DO UPDATE SET last_push_at = EXCLUDED.last_push_at
                """,
                req.device_id,
                user.id,
                now_utc,
            )

            await conn.execute(
                """
                INSERT INTO sync_state (user_id, last_push_device_id, last_push_at)
                VALUES ($1, $2, $3)
                ON CONFLICT (user_id) DO UPDATE SET
                    last_push_device_id = EXCLUDED.last_push_device_id,
                    last_push_at = EXCLUDED.last_push_at
                """,
                user.id,
                req.device_id,
                now_utc,
            )

    return SyncPushResponse(
        status="ok",
        pushed_accounts=len(req.accounts),
        pushed_categories=len(req.categories),
        pushed_transactions=len(req.transactions),
        pushed_recurring_transactions=len(req.recurring_transactions),
        pushed_prediction_corrections=len(req.prediction_corrections),
        server_push_at=now_utc,
    )


@router.post("/pull", response_model=SyncPullResponse)
async def sync_pull(
    req: SyncPullRequest,
    user: UserOut = Depends(get_current_user),
) -> SyncPullResponse:
    pool = await get_pool()
    now_utc = datetime.now(timezone.utc)

    async with pool.acquire() as conn:
        state = await conn.fetchrow(
            "SELECT last_push_device_id FROM sync_state WHERE user_id = $1",
            user.id,
        )
        last_device = state["last_push_device_id"] if state else None

        # Build conditions
        if req.full or req.since is None:
            acct_where = "WHERE user_id = $1"
            cat_where = "WHERE user_id = $1"
            txn_where = "WHERE user_id = $1"
            rec_where = "WHERE user_id = $1"
            pred_where = "WHERE user_id = $1"
            params = [user.id]
        else:
            acct_where = "WHERE user_id = $1 AND updated_at > $2"
            cat_where = "WHERE user_id = $1 AND updated_at > $2"
            txn_where = "WHERE user_id = $1 AND updated_at > $2"
            rec_where = "WHERE user_id = $1 AND updated_at > $2"
            pred_where = "WHERE user_id = $1 AND created_at > $2"
            params = [user.id, req.since]

        acct_rows = await conn.fetch(
            f"""
            SELECT id, name, type, currency, initial_balance, color, icon, note,
                   archived, created_at, updated_at
            FROM accounts {acct_where}
            """,
            *params,
        )

        cat_rows = await conn.fetch(
            f"""
            SELECT id, name, parent_id, icon, color, kind, is_system, archived,
                   created_at, updated_at
            FROM categories {cat_where}
            """,
            *params,
        )

        txn_rows = await conn.fetch(
            f"""
            SELECT id, type, amount, currency, exchange_rate, converted_amount,
                   account_id, to_account_id, category_id,
                   date, time, timezone, timestamp_unix, payee, note,
                   tags, attachments, location_name, latitude, longitude, recurring_id,
                   created_at, updated_at, is_deleted
            FROM transactions {txn_where}
            """,
            *params,
        )

        rec_rows = await conn.fetch(
            f"""
            SELECT id, series_id, type, amount, currency, account_id, to_account_id, category_id,
                   payee, note, frequency, interval_count, anchor_date, scheduled_time, timezone,
                   end_date, next_due_date, next_override_date, auto_submit, active,
                   created_at, updated_at
            FROM recurring_transactions {rec_where}
            """,
            *params,
        )

        pred_rows = await conn.fetch(
            f"""
            SELECT id, source, field, predicted_value, corrected_value,
                   context_json, transaction_id, sms_suggestion_id, created_at
            FROM prediction_corrections {pred_where}
            """,
            *params,
        )

        # Map to dicts with serializable types
        def _clean(d: dict[str, Any]) -> dict[str, Any]:
            res = {}
            for k, v in d.items():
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

        return SyncPullResponse(
            accounts=[_clean(dict(r)) for r in acct_rows],
            categories=[_clean(dict(r)) for r in cat_rows],
            transactions=[_clean(dict(r)) for r in txn_rows],
            recurring_transactions=[_clean(dict(r)) for r in rec_rows],
            prediction_corrections=[_clean(dict(r)) for r in pred_rows],
            server_time=now_utc,
            last_push_device_id=last_device,
        )
