"""Categories API router."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status

from finnapi.auth import UserOut, get_current_user
from finnapi.database import get_pool
from finnapi.models import CategoryCreate, CategoryResponse, CategoryUpdate

router = APIRouter(prefix="/categories", tags=["categories"])


@router.get("", response_model=list[CategoryResponse])
async def list_categories(
    include_archived: bool = Query(False, description="Include archived categories"),
    user: UserOut = Depends(get_current_user),
) -> list[CategoryResponse]:
    pool = await get_pool()
    where = "WHERE user_id = $1"
    if not include_archived:
        where += " AND archived = FALSE"

    async with pool.acquire() as conn:
        rows = await conn.fetch(
            f"""
            SELECT id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at
            FROM categories
            {where}
            ORDER BY name ASC
            """,
            user.id,
        )
        return [CategoryResponse(**dict(r)) for r in rows]


@router.post("", response_model=CategoryResponse, status_code=status.HTTP_201_CREATED)
async def create_category(
    req: CategoryCreate,
    user: UserOut = Depends(get_current_user),
) -> CategoryResponse:
    pool = await get_pool()
    cat_id = req.id or uuid.uuid4()

    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            INSERT INTO categories (
                id, user_id, name, parent_id, icon, color, kind, is_system, archived,
                created_at, updated_at
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            RETURNING id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at
            """,
            cat_id,
            user.id,
            req.name,
            req.parent_id,
            req.icon,
            req.color,
            req.kind,
            req.is_system,
        )
        return CategoryResponse(**dict(row))


@router.get("/{cat_id}", response_model=CategoryResponse)
async def get_category(
    cat_id: uuid.UUID,
    user: UserOut = Depends(get_current_user),
) -> CategoryResponse:
    pool = await get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            """
            SELECT id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at
            FROM categories
            WHERE user_id = $1 AND id = $2
            """,
            user.id,
            cat_id,
        )
        if not row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found")
        return CategoryResponse(**dict(row))


@router.patch("/{cat_id}", response_model=CategoryResponse)
async def update_category(
    cat_id: uuid.UUID,
    req: CategoryUpdate,
    user: UserOut = Depends(get_current_user),
) -> CategoryResponse:
    pool = await get_pool()
    updates = []
    params = [user.id, cat_id]
    idx = 3

    if req.name is not None:
        updates.append(f"name = ${idx}")
        params.append(req.name)
        idx += 1
    if req.parent_id is not None:
        updates.append(f"parent_id = ${idx}")
        params.append(req.parent_id)
        idx += 1
    if req.icon is not None:
        updates.append(f"icon = ${idx}")
        params.append(req.icon)
        idx += 1
    if req.color is not None:
        updates.append(f"color = ${idx}")
        params.append(req.color)
        idx += 1
    if req.kind is not None:
        updates.append(f"kind = ${idx}")
        params.append(req.kind)
        idx += 1
    if req.archived is not None:
        updates.append(f"archived = ${idx}")
        params.append(req.archived)
        idx += 1

    updates.append("updated_at = CURRENT_TIMESTAMP")

    async with pool.acquire() as conn:
        res = await conn.execute(
            f"UPDATE categories SET {', '.join(updates)} WHERE user_id = $1 AND id = $2",
            *params,
        )
        if res == "UPDATE 0":
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found")

    return await get_category(cat_id, user)


@router.delete("/{cat_id}", response_model=CategoryResponse)
async def archive_category(
    cat_id: uuid.UUID,
    user: UserOut = Depends(get_current_user),
) -> CategoryResponse:
    pool = await get_pool()
    async with pool.acquire() as conn:
        res = await conn.execute(
            "UPDATE categories SET archived = TRUE, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1 AND id = $2",
            user.id,
            cat_id,
        )
        if res == "UPDATE 0":
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Category not found")

    return await get_category(cat_id, user)
