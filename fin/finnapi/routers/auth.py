"""Authentication routes."""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, status

from finnapi.auth import (
    UserOut,
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from finnapi.database import get_pool
from finnapi.models import LoginRequest, RegisterRequest, TokenResponse

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(req: RegisterRequest) -> TokenResponse:
    pool = await get_pool()
    user_id = uuid.uuid4()
    hashed = hash_password(req.password)

    async with pool.acquire() as conn:
        existing = await conn.fetchval("SELECT id FROM users WHERE email = $1", req.email)
        if existing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="User with this email already exists",
            )

        await conn.execute(
            """
            INSERT INTO users (id, email, hashed_password, is_active)
            VALUES ($1, $2, $3, TRUE)
            """,
            user_id,
            req.email,
            hashed,
        )

    token = create_access_token(user_id, req.email)
    return TokenResponse(
        access_token=token,
        token_type="bearer",
        user_id=user_id,
        email=req.email,
    )


@router.post("/login", response_model=TokenResponse)
async def login(req: LoginRequest) -> TokenResponse:
    pool = await get_pool()
    async with pool.acquire() as conn:
        row = await conn.fetchrow(
            "SELECT id, email, hashed_password, is_active FROM users WHERE email = $1",
            req.email,
        )
        if not row or not verify_password(req.password, row["hashed_password"]):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Incorrect email or password",
            )
        if not row["is_active"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="User account is inactive",
            )

    token = create_access_token(row["id"], row["email"])
    return TokenResponse(
        access_token=token,
        token_type="bearer",
        user_id=row["id"],
        email=row["email"],
    )


@router.get("/me", response_model=UserOut)
async def get_me(user: UserOut = Depends(get_current_user)) -> UserOut:
    return user
