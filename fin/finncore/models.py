"""Pydantic v2 domain models for fin."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class AccountType(str, Enum):
    checking = "checking"
    savings = "savings"
    credit = "credit"
    cash = "cash"
    investment = "investment"
    loan = "loan"
    other = "other"


class TransactionType(str, Enum):
    income = "income"
    expense = "expense"
    transfer = "transfer"


class Account(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    name: str
    type: AccountType
    currency: str  # ISO 4217
    initial_balance: Decimal = Decimal("0")
    color: Optional[str] = None
    icon: Optional[str] = None
    note: Optional[str] = None
    archived: bool = False
    created_at: datetime = Field(default_factory=datetime.utcnow)

    # computed at query time, not stored
    balance: Optional[Decimal] = None


class Category(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    name: str
    parent_id: Optional[uuid.UUID] = None
    icon: Optional[str] = None
    color: Optional[str] = None
    is_system: bool = False
    archived: bool = False


class Transaction(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    type: TransactionType
    amount: Decimal
    currency: str  # ISO 4217
    exchange_rate: Decimal = Decimal("1")
    converted_amount: Decimal
    account_id: uuid.UUID
    to_account_id: Optional[uuid.UUID] = None
    category_id: Optional[uuid.UUID] = None
    date: date
    time: Optional[str] = None
    timezone: Optional[str] = None
    timestamp_unix: int
    payee: Optional[str] = None
    note: Optional[str] = None
    tags: list[str] = Field(default_factory=list)
    attachments: Optional[list[str]] = None
    location_name: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    created_at: datetime = Field(default_factory=datetime.utcnow)
    updated_at: datetime = Field(default_factory=datetime.utcnow)
    is_deleted: bool = False
