"""Pydantic request and response schemas for finnapi."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Any, Optional

from pydantic import BaseModel, ConfigDict, EmailStr, Field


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


# --- Auth Schemas ---
class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=6)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user_id: uuid.UUID
    email: str


# --- Account Schemas ---
class AccountCreate(BaseModel):
    id: Optional[uuid.UUID] = None
    name: str
    type: AccountType
    currency: str
    initial_balance: Decimal = Decimal("0")
    color: Optional[str] = None
    icon: Optional[str] = None
    note: Optional[str] = None


class AccountUpdate(BaseModel):
    name: Optional[str] = None
    type: Optional[AccountType] = None
    currency: Optional[str] = None
    initial_balance: Optional[Decimal] = None
    color: Optional[str] = None
    icon: Optional[str] = None
    note: Optional[str] = None
    archived: Optional[bool] = None


class AccountResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    type: AccountType
    currency: str
    initial_balance: Decimal
    color: Optional[str] = None
    icon: Optional[str] = None
    note: Optional[str] = None
    archived: bool
    created_at: datetime
    updated_at: datetime
    balance: Optional[Decimal] = None


# --- Category Schemas ---
class CategoryCreate(BaseModel):
    id: Optional[uuid.UUID] = None
    name: str
    parent_id: Optional[uuid.UUID] = None
    icon: Optional[str] = None
    color: Optional[str] = None
    kind: Optional[str] = None
    is_system: bool = False


class CategoryUpdate(BaseModel):
    name: Optional[str] = None
    parent_id: Optional[uuid.UUID] = None
    icon: Optional[str] = None
    color: Optional[str] = None
    kind: Optional[str] = None
    archived: Optional[bool] = None


class CategoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    parent_id: Optional[uuid.UUID] = None
    icon: Optional[str] = None
    color: Optional[str] = None
    kind: Optional[str] = None
    is_system: bool
    archived: bool
    created_at: datetime
    updated_at: datetime


# --- Transaction Schemas ---
class TransactionCreate(BaseModel):
    id: Optional[uuid.UUID] = None
    type: TransactionType
    amount: Decimal
    currency: str
    exchange_rate: Decimal = Decimal("1")
    converted_amount: Optional[Decimal] = None
    account_id: uuid.UUID
    to_account_id: Optional[uuid.UUID] = None
    category_id: Optional[uuid.UUID] = None
    date: date
    time: Optional[str] = None
    timezone: Optional[str] = None
    timestamp_unix: Optional[int] = None
    payee: Optional[str] = None
    note: Optional[str] = None
    tags: list[str] = Field(default_factory=list)
    attachments: Optional[list[str]] = None
    location_name: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    recurring_id: Optional[uuid.UUID] = None


class TransactionUpdate(BaseModel):
    type: Optional[TransactionType] = None
    amount: Optional[Decimal] = None
    currency: Optional[str] = None
    exchange_rate: Optional[Decimal] = None
    converted_amount: Optional[Decimal] = None
    account_id: Optional[uuid.UUID] = None
    to_account_id: Optional[uuid.UUID] = None
    category_id: Optional[uuid.UUID] = None
    date: Optional[date] = None
    time: Optional[str] = None
    timezone: Optional[str] = None
    payee: Optional[str] = None
    note: Optional[str] = None
    tags: Optional[list[str]] = None
    attachments: Optional[list[str]] = None
    location_name: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    recurring_id: Optional[uuid.UUID] = None
    is_deleted: Optional[bool] = None


class TransactionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    type: TransactionType
    amount: Decimal
    currency: str
    exchange_rate: Decimal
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
    tags: list[str]
    attachments: Optional[list[str]] = None
    location_name: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    recurring_id: Optional[uuid.UUID] = None
    created_at: datetime
    updated_at: datetime
    is_deleted: bool


# --- Sync Schemas ---
class SyncAccountItem(BaseModel):
    id: uuid.UUID
    name: str
    type: str
    currency: str
    initial_balance: Decimal
    color: Optional[str] = None
    icon: Optional[str] = None
    note: Optional[str] = None
    archived: bool
    created_at: datetime
    updated_at: Optional[datetime] = None


class SyncCategoryItem(BaseModel):
    id: uuid.UUID
    name: str
    parent_id: Optional[uuid.UUID] = None
    icon: Optional[str] = None
    color: Optional[str] = None
    kind: Optional[str] = None
    is_system: bool
    archived: bool
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class SyncTransactionItem(BaseModel):
    id: uuid.UUID
    type: str
    amount: Decimal
    currency: str
    exchange_rate: Decimal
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
    recurring_id: Optional[uuid.UUID] = None
    created_at: datetime
    updated_at: datetime
    is_deleted: bool


class SyncRecurringTransactionItem(BaseModel):
    id: uuid.UUID
    series_id: uuid.UUID
    type: str
    amount: Decimal
    currency: str
    account_id: uuid.UUID
    to_account_id: Optional[uuid.UUID] = None
    category_id: Optional[uuid.UUID] = None
    payee: Optional[str] = None
    note: Optional[str] = None
    frequency: str
    interval_count: int = 1
    anchor_date: date
    scheduled_time: Optional[str] = None
    timezone: Optional[str] = None
    end_date: Optional[date] = None
    next_due_date: date
    next_override_date: Optional[date] = None
    auto_submit: bool = False
    active: bool = True
    created_at: datetime
    updated_at: datetime


class SyncPredictionCorrectionItem(BaseModel):
    id: uuid.UUID
    source: str
    field: str
    predicted_value: Optional[str] = None
    corrected_value: Optional[str] = None
    context_json: Optional[str] = None
    transaction_id: Optional[uuid.UUID] = None
    sms_suggestion_id: Optional[uuid.UUID] = None
    created_at: datetime


class SyncPushRequest(BaseModel):
    device_id: str
    force: bool = False
    accounts: list[SyncAccountItem] = Field(default_factory=list)
    categories: list[SyncCategoryItem] = Field(default_factory=list)
    transactions: list[SyncTransactionItem] = Field(default_factory=list)
    recurring_transactions: list[SyncRecurringTransactionItem] = Field(default_factory=list)
    prediction_corrections: list[SyncPredictionCorrectionItem] = Field(default_factory=list)


class SyncPushResponse(BaseModel):
    status: str = "ok"
    pushed_accounts: int
    pushed_categories: int
    pushed_transactions: int
    pushed_recurring_transactions: int = 0
    pushed_prediction_corrections: int = 0
    server_push_at: datetime


class SyncPullRequest(BaseModel):
    device_id: str
    since: Optional[datetime] = None
    full: bool = False


class SyncPullResponse(BaseModel):
    accounts: list[dict[str, Any]]
    categories: list[dict[str, Any]]
    transactions: list[dict[str, Any]]
    recurring_transactions: list[dict[str, Any]] = Field(default_factory=list)
    prediction_corrections: list[dict[str, Any]] = Field(default_factory=list)
    server_time: datetime
    last_push_device_id: Optional[str] = None


class SyncStatusResponse(BaseModel):
    last_push_device_id: Optional[str] = None
    last_push_at: Optional[datetime] = None
    device_registered: bool = False
