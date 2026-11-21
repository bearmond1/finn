"""Accounts API router."""
from __future__ import annotations

import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status

from finnapi.auth import UserOut, get_current_user
from finnapi.database import get_pool
from finnapi.models import AccountCreate, AccountResponse, AccountUpdate

router = APIRouter(prefix="/accounts", tags=["accounts"])


@router.get("", response_model=list[AccountResponse])
async def list_accounts(
    include_archived: bool = Query(False, description="Include archived accounts"),
    user: UserOut = Depends(get_current_user),
) -> list[AccountResponse]:
    pool = await get_pool()
    where = "WHERE a.user_id = $1"
    if not include_archived:
        where += " AND a.archived = FALSE"

    async with pool.acquire() as conn:
        rows = await conn.fetch(
            f"""
            SELECT
                a.id, a.name, a.type, a.currency, a.initial_balance,
                a.color, a.icon, a.note, a.archived, a.created_at, a.updated_at,
                COALESCE(a.initial_balance, 0)
                + COALESCE(SUM(CASE
                    WHEN t.type = 'income'   AND t.account_id = a.id THEN t.converted_amount
                    WHEN t.type = 'transfer' AND t.to_account_id = a.id THEN t.converted_amount
                    ELSE 0
                  END), 0)
                - COALESCE(SUM(CASE
                    WHEN t.type = 'expense'  AND t.account_id = a.id THEN t.converted_amount
                    WHEN t.type = 'transfer' AND t.account_id = a.id THEN t.converted_amount
                    ELSE 0
                  END), 0) AS balance
            FROM accounts a
            LEFT JOIN transactions t
                ON (t.account_id = a.id OR t.to_account_id = a.id)
                AND t.user_id = a.user_id
                AND t.is_deleted = FALSE
            {where}
            GROUP BY a.id, a.name, a.type, a.currency, a.initial_balance,
                     a.color, a.icon, a.note, a.archived, a.created_at, a.updated_at
            ORDER BY a.created_at ASC
            """,
            user.id,
        )

        return [AccountResponse(**dict(r)) for r in rows]


@router.post("", response_model=AccountResponse, status_code=status.HTTP_201_CREATED)
async def create_account(
    req: AccountCreate,
    user: UserOut = Depends(get_current_user),
) -> AccountResponse:
    pool = await get_pool()
    account_id = req.id or uuid.uuid4()

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            INSERT INTO accounts (
                id, user_id, name, type, currency, initial_balance,
                color, icon, note, archived, created_at, updated_at
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            RETURNING id, name, type, currency, initial_balance, color, icon, note, archived, created_at, updated_at
            """,
            account_id,
            user.id,
            req.name,
            req.type.value,
            req.currency.upper(),
            req.initial_balance,
            req.color,
            req.icon,
            req.note,
        )

        data = dict(row)
        data["balance"] = row["initial_balance"]
        return AccountResponse(**data)


@router.get("/{account_id}", response_model=AccountResponse)
async def get_account(
    account_id: uuid.UUID,
    user: UserOut = Depends(get_current_user),
) -> AccountResponse:
    pool = await get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT
                a.id, a.name, a.type, a.currency, a.initial_balance,
                a.color, a.icon, a.note, a.archived, a.created_at, a.updated_at,
                COALESCE(a.initial_balance, 0)
                + COALESCE(SUM(CASE
                    WHEN t.type = 'income'   AND t.account_id = a.id THEN t.converted_amount
                    WHEN t.type = 'transfer' AND t.to_account_id = a.id THEN t.converted_amount
                    ELSE 0
                  END), 0)
                - COALESCE(SUM(CASE
                    WHEN t.type = 'expense'  AND t.account_id = a.id THEN t.converted_amount
                    WHEN t.type = 'transfer' AND t.account_id = a.id THEN t.converted_amount
                    ELSE 0
                  END), 0) AS balance
            FROM accounts a
            LEFT JOIN transactions t
                ON (t.account_id = a.id OR t.to_account_id = a.id)
                AND t.user_id = a.user_id
                AND t.is_deleted = FALSE
            WHERE a.user_id = $1 AND a.id = $2
            GROUP BY a.id, a.name, a.type, a.currency, a.initial_balance,
                     a.color, a.icon, a.note, a.archived, a.created_at, a.updated_at
            """,
            user.id,
            account_id,
        )
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")
        return AccountResponse(**dict(row))


@router.patch("/{account_id}", response_model=AccountResponse)
async def update_account(
    account_id: uuid.UUID,
    req: AccountUpdate,
    user: UserOut = Depends(get_current_user),
) -> AccountResponse:
    pool = await get_pool()
    updates = []
    params = [user.id, account_id]
    idx = 3

    if req.name is not None:
        updates.append(f"name = ${idx}")
        params.append(req.name)
        idx += 1
    if req.type is not None:
        updates.append(f"type = ${idx}")
        params.append(req.type.value)
        idx += 1
    if req.currency is not None:
        updates.append(f"currency = ${idx}")
        params.append(req.currency.upper())
        idx += 1
    if req.initial_balance is not None:
        updates.append(f"initial_balance = ${idx}")
        params.append(req.initial_balance)
        idx += 1
    if req.color is not None:
        updates.append(f"color = ${idx}")
        params.append(req.color)
        idx += 1
    if req.icon is not None:
        updates.append(f"icon = ${idx}")
        params.append(req.icon)
        idx += 1
    if req.note is not None:
        updates.append(f"note = ${idx}")
        params.append(req.note)
        idx += 1
    if req.archived is not None:
        updates.append(f"archived = ${idx}")
        params.append(req.archived)
        idx += 1

    updates.append("updated_at = CURRENT_TIMESTAMP")

    async with pool.acquire() as conn:
        res = await conn.execute(
            f"UPDATE accounts SET {', '.join(updates)} WHERE user_id = $1 AND id = $2",
            *params,
        )
        if res == "UPDATE 0":
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")

    return await get_account(account_id, user)


@router.delete("/{account_id}", response_model=AccountResponse)
async def archive_account(
    account_id: uuid.UUID,
    user: UserOut = Depends(get_current_user),
) -> AccountResponse:
    pool = await get_pool()
    async with pool.acquire() as conn:
        res = await conn.execute(
            "UPDATE accounts SET archived = TRUE, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND id = $2",
            user.id,
            account_id,
        )
        if res == "UPDATE 0":
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")

    return await get_account(account_id, user)
