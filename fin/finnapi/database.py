"""Database connection pool and custom migration runner for PostgreSQL."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Optional

import asyncpg

from finnapi.config import settings

logger = logging.getLogger(__name__)

_pool: Optional[asyncpg.Pool] = None


async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(
            dsn=settings.database_url,
            min_size=2,
            max_size=10,
        )
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


async def run_migrations(pool: asyncpg.Pool) -> None:
    """Apply any unapplied SQL migrations in sorted order."""
    async with pool.acquire() as conn:
        # Bootstrap schema_version
        await conn.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_version (
                version INTEGER PRIMARY KEY,
                applied_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            );
            """
        )

        migrations_dir = Path(__file__).parent / "migrations"
        sql_files = sorted(migrations_dir.glob("*.sql"))

        for sql_file in sql_files:
            version = int(sql_file.stem.split("_")[0])
            already_applied = await conn.fetchval(
                "SELECT COUNT(*) FROM schema_version WHERE version = $1",
                version,
            )
            if already_applied:
                continue

            sql = sql_file.read_text(encoding="utf-8")
            logger.info("Applying migration %s...", sql_file.name)
            async with conn.transaction():
                await conn.execute(sql)
                await conn.execute(
                    "INSERT INTO schema_version (version) VALUES ($1)",
                    version,
                )
            logger.info("Applied migration %s.", sql_file.name)
