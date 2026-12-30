"""Pytest configuration for finnapi tests."""

from __future__ import annotations

import sys
from pathlib import Path

# Ensure 'fin' directory is in sys.path
fin_dir = Path(__file__).parent.parent / "fin"
if str(fin_dir) not in sys.path:
    sys.path.insert(0, str(fin_dir))
