"""Configuration settings for finnapi."""

from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    database_url: str = os.environ.get(
        "DATABASE_URL",
        "postgresql://postgres:postgres@localhost:5432/finndb",
    )
    secret_key: str = os.environ.get(
        "SECRET_KEY",
        "dev-secret-key-change-in-production-1234567890",
    )
    algorithm: str = "HS256"
    access_token_expire_days: int = 30
    api_prefix: str = "/api/v1"


settings = Settings()
