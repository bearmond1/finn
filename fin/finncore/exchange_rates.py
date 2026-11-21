"""Exchange rate fetching with 24-hour cache and offline fallback."""
from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Optional

import httpx

from finncore.database import get_rates_cache_path

_BASE_URL = "https://open.er-api.com/v6/latest/{base}"
_CACHE_TTL = 86400  # 24 hours in seconds


def _load_cache() -> dict:
    cache_path = get_rates_cache_path()
    if cache_path.exists():
        try:
            return json.loads(cache_path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            pass
    return {}


def _save_cache(data: dict) -> None:
    cache_path = get_rates_cache_path()
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def fetch_rate(
    base: str,
    target: str,
    offline_warning_fn=None,
) -> Optional[float]:
    """
    Fetch the exchange rate from base to target currency.

    Returns None if both currencies are the same (use 1.0 in that case).
    Uses a 24-hour on-disk cache. Falls back to cached value if offline.
    """
    base = base.upper()
    target = target.upper()

    if base == target:
        return 1.0

    cache = _load_cache()
    now = time.time()

    # Check cache freshness
    cache_key = base
    cached_entry = cache.get(cache_key, {})
    cached_at = cached_entry.get("timestamp", 0)
    cached_rates = cached_entry.get("rates", {})

    if now - cached_at < _CACHE_TTL and target in cached_rates:
        return float(cached_rates[target])

    # Attempt network fetch
    try:
        response = httpx.get(_BASE_URL.format(base=base), timeout=10.0)
        response.raise_for_status()
        data = response.json()
        rates = data.get("rates", {})
        cache[cache_key] = {"timestamp": now, "rates": rates}
        _save_cache(cache)
        return float(rates.get(target, cached_rates.get(target, 1.0)))
    except Exception:
        # Offline or error – fall back to cached value
        if target in cached_rates:
            if offline_warning_fn:
                offline_warning_fn(
                    f"[yellow]⚠ Offline: using cached rate for {base}→{target}[/yellow]"
                )
            return float(cached_rates[target])
        if offline_warning_fn:
            offline_warning_fn(
                f"[red]⚠ Could not fetch rate for {base}→{target} and no cache available. Using 1.0[/red]"
            )
        return 1.0
