"""Configuration management for finn CLI (~/.config/finn/config.toml)."""

from __future__ import annotations

import tomllib
import uuid
from pathlib import Path
from typing import Any, Optional

import tomli_w

from finncore.database import get_config_dir


def get_config_file() -> Path:
    config_dir = get_config_dir()
    config_dir.mkdir(parents=True, exist_ok=True)
    return config_dir / "config.toml"


def load_config() -> dict[str, Any]:
    cfg_file = get_config_file()
    if not cfg_file.exists():
        return {}
    try:
        with open(cfg_file, "rb") as f:
            return tomllib.load(f)
    except Exception:
        return {}


def save_config(data: dict[str, Any]) -> None:
    cfg_file = get_config_file()
    with open(cfg_file, "wb") as f:
        tomli_w.dump(data, f)


def get_device_id() -> str:
    cfg = load_config()
    dev_id = cfg.get("device_id")
    if not dev_id:
        dev_id = str(uuid.uuid4())
        cfg["device_id"] = dev_id
        save_config(cfg)
    return dev_id


def get_server_url() -> str:
    cfg = load_config()
    return cfg.get("server_url", "http://localhost:8000").rstrip("/")


def set_server_url(url: str) -> None:
    cfg = load_config()
    cfg["server_url"] = url.rstrip("/")
    save_config(cfg)


def get_auth_token() -> Optional[str]:
    cfg = load_config()
    return cfg.get("token")


def set_auth_token(token: Optional[str], email: Optional[str] = None) -> None:
    cfg = load_config()
    if token:
        cfg["token"] = token
        if email:
            cfg["email"] = email
    else:
        cfg.pop("token", None)
        cfg.pop("email", None)
    save_config(cfg)


def get_last_sync_at() -> Optional[str]:
    cfg = load_config()
    return cfg.get("last_sync_at")


def set_last_sync_at(timestamp: str) -> None:
    cfg = load_config()
    cfg["last_sync_at"] = timestamp
    save_config(cfg)
