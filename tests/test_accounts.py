"""Tests for account operations."""

from __future__ import annotations

from decimal import Decimal

from finncore.accounts import (
    archive_account,
    create_account,
    edit_account,
    list_accounts,
    resolve_account,
)
from finncore.models import AccountType


def test_create_and_get_account(db):
    acc = create_account(
        db,
        name="Checking",
        type=AccountType.checking,
        currency="USD",
        initial_balance=Decimal("100.50"),
        note="Emergency fund",
    )
    assert acc.name == "Checking"
    assert acc.currency == "USD"
    assert acc.initial_balance == Decimal("100.50")
    assert acc.note == "Emergency fund"
    assert not acc.archived


def test_list_accounts_and_resolve(db):
    create_account(
        db,
        name="Savings",
        type=AccountType.savings,
        currency="EUR",
        initial_balance=Decimal(500),
    )
    accounts = list_accounts(db)
    assert len(accounts) >= 1

    resolved = resolve_account(db, "Savings")
    assert resolved.name == "Savings"
    assert resolved.currency == "EUR"


def test_edit_and_archive_account(db):
    acc = create_account(db, name="Old Wallet", type=AccountType.cash, currency="USD")
    updated = edit_account(db, str(acc.id), name="New Wallet", note="Updated note")
    assert updated.name == "New Wallet"
    assert updated.note == "Updated note"

    archived = archive_account(db, str(acc.id), archived=True)
    assert archived.archived

    active = list_accounts(db, include_archived=False)
    assert not any(a.id == acc.id for a in active)
