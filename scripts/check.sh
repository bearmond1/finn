#!/usr/bin/env bash
set -e

echo "==> Running ruff check..."
ruff check .

echo "==> Running ruff format check..."
ruff format --check .

echo "==> Running pytest test suite..."
pytest

echo "==> Checking API client build..."
npm --prefix packages/api-client run build

echo "==> Checking mobile TypeScript..."
npm --prefix apps/mobile run typecheck

echo "==> Running mobile unit tests..."
npm --prefix apps/mobile run test

echo "==> All checks passed!"
