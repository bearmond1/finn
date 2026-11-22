"""Tests for finn CLI commands via CliRunner."""

from __future__ import annotations

from finncli.main import app
from typer.testing import CliRunner

runner = CliRunner()


def test_cli_help():
    res = runner.invoke(app, ["-h"])
    assert res.exit_code == 0
    assert "Personal Finance CLI" in res.stdout
    assert "account" in res.stdout
    assert "transaction" in res.stdout
    assert "category" in res.stdout
    assert "auth" in res.stdout
    assert "sync" in res.stdout


def test_cli_category_list():
    res = runner.invoke(app, ["category", "list"])
    assert res.exit_code == 0
    assert "Food & Dining" in res.stdout


def test_cli_account_list():
    res = runner.invoke(app, ["account", "list"])
    assert res.exit_code == 0
