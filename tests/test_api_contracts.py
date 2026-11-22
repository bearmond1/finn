"""Tests for FastAPI OpenAPI contracts and endpoints."""

from __future__ import annotations

from fastapi.testclient import TestClient
from finnapi.main import app

client = TestClient(app)


def test_health_endpoint():
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "service": "finnapi"}


def test_openapi_schema():
    res = client.get("/openapi.json")
    assert res.status_code == 200
    data = res.json()
    assert "paths" in data
    paths = data["paths"]

    # Invariants: all core endpoints must exist in schema
    assert "/api/v1/auth/register" in paths
    assert "/api/v1/auth/login" in paths
    assert "/api/v1/accounts" in paths
    assert "/api/v1/categories" in paths
    assert "/api/v1/transactions" in paths
    assert "/api/v1/export/json" in paths
    assert "/api/v1/sync/push" in paths
    assert "/api/v1/sync/pull" in paths
