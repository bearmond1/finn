"""Tests for transaction operations and invariants."""

from __future__ import annotations

from decimal import Decimal

import pytest
from finncore.accounts import create_account, list_accounts
from finncore.categories import resolve_category
from finncore.models import AccountType, TransactionType
from finncore.transactions import add_transaction


def test_add_transaction_success(db):
    acc = create_account(
        db,
        name="Main USD",
        type=AccountType.checking,
        currency="USD",
        initial_balance=Decimal(1000),
    )
    cat = resolve_category(db, "Groceries")

    txn = add_transaction(
        db,
        type=TransactionType.expense,
        amount=Decimal("50.00"),
        currency="USD",
        account_id=str(acc.id),
        category_id=str(cat.id),
        note="Weekly groceries",
    )
    assert txn.amount == Decimal("50.00")
    assert txn.currency == "USD"
    assert txn.exchange_rate == Decimal(1)
    assert txn.converted_amount == Decimal("50.00")
    assert txn.timestamp_unix > 0
    assert txn.timezone is not None

    # Check updated balance: 1000 - 50 = 950
    accounts = list_accounts(db)
    updated_acc = next(a for a in accounts if a.id == acc.id)
    assert updated_acc.balance == Decimal("950.00")


def test_currency_mismatch_raises_error(db):
    acc = create_account(
        db,
        name="EUR Wallet",
        type=AccountType.cash,
        currency="EUR",
        initial_balance=Decimal(200),
    )

    with pytest.raises(ValueError, match="must match account currency"):
        add_transaction(
            db,
            type=TransactionType.expense,
            amount=Decimal("20.00"),
            currency="USD",  # Mismatch!
            account_id=str(acc.id),
        )


def test_transfer_balance_calculation(db):
    acc1 = create_account(
        db,
        name="Source",
        type=AccountType.checking,
        currency="USD",
        initial_balance=Decimal(500),
    )
    acc2 = create_account(
        db,
        name="Dest",
        type=AccountType.savings,
        currency="USD",
        initial_balance=Decimal(100),
    )

    add_transaction(
        db,
        type=TransactionType.transfer,
        amount=Decimal("200.00"),
        currency="USD",
        account_id=str(acc1.id),
        to_account_id=str(acc2.id),
    )

    accounts = {a.name: a.balance for a in list_accounts(db)}
    assert accounts["Source"] == Decimal("300.00")
    assert accounts["Dest"] == Decimal("300.00")
