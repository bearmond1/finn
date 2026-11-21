"""Pytest fixtures for finn."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import duckdb
import pytest

# Ensure 'fin' directory is in sys.path
fin_dir = Path(__file__).parent.parent / "fin"
if str(fin_dir) not in sys.path:
    sys.path.insert(0, str(fin_dir))

from finncore.categories_seed import seed_categories
from finncore.database import run_migrations


@pytest.fixture
def db():
    """In-memory DuckDB database fixture with migrations and categories applied."""
    conn = duckdb.connect(":memory:")
    run_migrations(conn)
    seed_categories(conn)
    yield conn
    conn.close()
