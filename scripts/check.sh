#!/usr/bin/env bash
set -e

echo "==> Running ruff check..."
ruff check .

echo "==> Running ruff format check..."
ruff format --check .

echo "==> Running pytest test suite..."
pytest

echo "==> All checks passed!"
