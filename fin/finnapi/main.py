"""FastAPI application entry point."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from finnapi.config import settings
from finnapi.database import close_pool, get_pool, run_migrations
from finnapi.routers import accounts, auth, categories, export, sync, transactions

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: initialize connection pool and apply migrations
    logger.info("Initializing database pool and running migrations...")
    try:
        pool = await get_pool()
        await run_migrations(pool)
        logger.info("Database ready.")
    except Exception as e:
        logger.warning(
            "Could not connect to PostgreSQL on startup (%s). "
            "Ensure PostgreSQL is running if you plan to use cloud sync/API.",
            e,
        )
    yield
    # Shutdown: close connection pool
    await close_pool()


app = FastAPI(
    title="Finn API",
    description="Cloud sync backend and Open Data API for the Finn personal finance ecosystem.",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix=settings.api_prefix)
app.include_router(accounts.router, prefix=settings.api_prefix)
app.include_router(categories.router, prefix=settings.api_prefix)
app.include_router(transactions.router, prefix=settings.api_prefix)
app.include_router(export.router, prefix=settings.api_prefix)
app.include_router(sync.router, prefix=settings.api_prefix)


@app.get("/health")
async def health_check():
    return {"status": "ok", "service": "finnapi"}


def run():
    uvicorn.run("finnapi.main:app", host="0.0.0.0", port=8000, reload=True)


if __name__ == "__main__":
    run()
