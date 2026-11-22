"""Tests for exports to CSV, JSON, and Parquet."""

from __future__ import annotations

from decimal import Decimal
from pathlib import Path

from finncore.accounts import create_account
from finncore.exports import export_csv, export_json, export_parquet
from finncore.models import AccountType, TransactionType
from finncore.transactions import add_transaction


def test_exports(db, tmp_path: Path):
    acc = create_account(
        db, name="Test Acct", type=AccountType.checking, currency="USD"
    )
    add_transaction(
        db,
        type=TransactionType.expense,
        amount=Decimal("12.50"),
        currency="USD",
        account_id=str(acc.id),
    )

    csv_path = tmp_path / "test.csv"
    count = export_csv(db, csv_path)
    assert count == 1
    assert csv_path.exists()
    assert "12.5" in csv_path.read_text(encoding="utf-8")

    json_path = tmp_path / "test.json"
    count = export_json(db, json_path)
    assert count == 1
    assert json_path.exists()

    parquet_path = tmp_path / "test.parquet"
    count = export_parquet(db, parquet_path)
    assert count == 1
    assert parquet_path.exists()
