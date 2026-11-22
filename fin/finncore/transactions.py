"""Transaction CRUD operations."""

from __future__ import annotations

import json
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Optional

import duckdb

from finncore.models import Transaction, TransactionType


def add_transaction(
    conn: duckdb.DuckDBPyConnection,
    type: TransactionType,
    amount: Decimal,
    currency: str,
    account_id: str,
    txn_date: Optional[date] = None,
    txn_time: Optional[str] = None,
    timezone: Optional[str] = None,
    exchange_rate: Decimal = Decimal("1"),
    converted_amount: Optional[Decimal] = None,
    to_account_id: Optional[str] = None,
    category_id: Optional[str] = None,
    payee: Optional[str] = None,
    note: Optional[str] = None,
    tags: Optional[list[str]] = None,
    attachments: Optional[list[str]] = None,
    location_name: Optional[str] = None,
    latitude: Optional[float] = None,
    longitude: Optional[float] = None,
) -> Transaction:
    """Insert a new transaction and return the Transaction model."""
    # Enforce transaction currency matches account currency
    acc_row = conn.execute("SELECT currency FROM accounts WHERE id = ?", [account_id]).fetchone()
    if acc_row and acc_row[0].upper() != currency.upper():
        raise ValueError(
            f"Transaction currency '{currency.upper()}' must match account currency '{acc_row[0].upper()}'"
        )

    txn_id = str(uuid.uuid4())
    exchange_rate = Decimal("1")
    converted_amount = amount

    # Automatic date, time, timezone, and timestamp_unix
    now = datetime.now().astimezone()
    if txn_date is None:
        txn_date = now.date()
    if txn_time is None:
        txn_time = now.strftime("%H:%M:%S")
    if timezone is None:
        offset = now.strftime("%z")
        timezone = f"{offset[:3]}:{offset[3:]}" if len(offset) == 5 else offset

    # Compute unix epoch timestamp automatically
    try:
        dt = datetime.fromisoformat(f"{txn_date.isoformat()}T{txn_time}{timezone}")
        timestamp_unix = int(dt.timestamp())
    except Exception:
        timestamp_unix = int(now.timestamp())

    tags_json = json.dumps(tags or [])
    attachments_json = json.dumps(attachments) if attachments else None
    now_utc = datetime.utcnow()

    conn.execute(
        """
        INSERT INTO transactions (
            id, type, amount, currency, exchange_rate, converted_amount,
            account_id, to_account_id, category_id,
            date, time, timezone, timestamp_unix, payee, note, tags, attachments,
            location_name, latitude, longitude,
            created_at, updated_at, is_deleted
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,FALSE)
        """,
        [
            txn_id,
            type.value,
            str(amount),
            currency.upper(),
            str(exchange_rate),
            str(converted_amount),
            account_id,
            to_account_id,
            category_id,
            txn_date.isoformat(),
            txn_time,
            timezone,
            timestamp_unix,
            payee,
            note,
            tags_json,
            attachments_json,
            location_name,
            latitude,
            longitude,
            now_utc.isoformat(),
            now_utc.isoformat(),
        ],
    )
    return get_transaction(conn, txn_id)


def get_transaction(conn: duckdb.DuckDBPyConnection, txn_id: str) -> Transaction:
    """Fetch a single transaction by ID or prefix."""
    raw = txn_id.strip()
    row = conn.execute(
        """
        SELECT id, type, amount, currency, exchange_rate, converted_amount,
               account_id, to_account_id, category_id,
               date, time, timezone, timestamp_unix, payee, note, tags,
               attachments, location_name, latitude, longitude,
               created_at, updated_at, is_deleted
        FROM transactions WHERE id = ?
        """,
        [raw],
    ).fetchone()
    if row is None:
        prefix_rows = conn.execute(
            """
            SELECT id, type, amount, currency, exchange_rate, converted_amount,
                   account_id, to_account_id, category_id,
                   date, time, timezone, timestamp_unix, payee, note, tags,
                   attachments, location_name, latitude, longitude,
                   created_at, updated_at, is_deleted
            FROM transactions WHERE id LIKE ?
            """,
            [f"{raw}%"],
        ).fetchall()
        if len(prefix_rows) == 1:
            row = prefix_rows[0]
        elif len(prefix_rows) > 1:
            raise ValueError(f"Ambiguous transaction ID prefix '{raw}'.")
    if row is None:
        raise ValueError(f"Transaction '{raw}' not found")
    return _row_to_transaction(row)


def list_transactions(
    conn: duckdb.DuckDBPyConnection,
    account_id: Optional[str] = None,
    type: Optional[TransactionType] = None,
    category_id: Optional[str] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
    include_deleted: bool = False,
    limit: int = 50,
    offset: int = 0,
) -> list[Transaction]:
    """List transactions with optional filters."""
    conditions: list[str] = []
    params: list = []

    if not include_deleted:
        conditions.append("is_deleted = FALSE")
    if account_id:
        conditions.append("(account_id = ? OR to_account_id = ?)")
        params.extend([account_id, account_id])
    if type:
        conditions.append("type = ?")
        params.append(type.value)
    if category_id:
        conditions.append("category_id = ?")
        params.append(category_id)
    if start_date:
        conditions.append("date >= ?")
        params.append(start_date.isoformat())
    if end_date:
        conditions.append("date <= ?")
        params.append(end_date.isoformat())

    where = ("WHERE " + " AND ".join(conditions)) if conditions else ""
    params.extend([limit, offset])

    rows = conn.execute(
        f"""
        SELECT id, type, amount, currency, exchange_rate, converted_amount,
               account_id, to_account_id, category_id,
               date, time, timezone, timestamp_unix, payee, note, tags,
               attachments, location_name, latitude, longitude,
               created_at, updated_at, is_deleted
        FROM transactions {where}
        ORDER BY timestamp_unix DESC, created_at DESC
        LIMIT ? OFFSET ?
        """,
        params,
    ).fetchall()
    return [_row_to_transaction(r) for r in rows]


def edit_transaction(
    conn: duckdb.DuckDBPyConnection,
    txn_id: str,
    amount: Optional[Decimal] = None,
    currency: Optional[str] = None,
    exchange_rate: Optional[Decimal] = None,
    converted_amount: Optional[Decimal] = None,
    category_id: Optional[str] = None,
    payee: Optional[str] = None,
    note: Optional[str] = None,
    tags: Optional[list[str]] = None,
    txn_date: Optional[date] = None,
    txn_time: Optional[str] = None,
    location_name: Optional[str] = None,
) -> Transaction:
    """Update mutable fields of a transaction."""
    current = get_transaction(conn, txn_id)

    updates: list[str] = []
    params: list = []

    new_date = txn_date or current.date
    new_time = txn_time or current.time or "00:00:00"
    new_tz = current.timezone or "+00:00"

    if txn_date is not None or txn_time is not None:
        try:
            dt = datetime.fromisoformat(f"{new_date.isoformat()}T{new_time}{new_tz}")
            updates.append("timestamp_unix = ?")
            params.append(int(dt.timestamp()))
        except Exception:
            pass

    if amount is not None:
        updates.append("amount = ?")
        params.append(str(amount))
        updates.append("converted_amount = ?")
        params.append(str(amount))
        updates.append("exchange_rate = ?")
        params.append("1")
    if currency is not None:
        acc_row = conn.execute(
            "SELECT currency FROM accounts WHERE id = ?", [str(current.account_id)]
        ).fetchone()
        if acc_row and acc_row[0].upper() != currency.upper():
            raise ValueError(
                f"Transaction currency '{currency.upper()}' must match account currency '{acc_row[0].upper()}'"
            )
        updates.append("currency = ?")
        params.append(currency.upper())
    if category_id is not None:
        updates.append("category_id = ?")
        params.append(category_id)
    if payee is not None:
        updates.append("payee = ?")
        params.append(payee)
    if note is not None:
        updates.append("note = ?")
        params.append(note)
    if tags is not None:
        updates.append("tags = ?")
        params.append(json.dumps(tags))
    if txn_date is not None:
        updates.append("date = ?")
        params.append(txn_date.isoformat())
    if txn_time is not None:
        updates.append("time = ?")
        params.append(txn_time)
    if location_name is not None:
        updates.append("location_name = ?")
        params.append(location_name)

    updates.append("updated_at = ?")
    params.append(datetime.utcnow().isoformat())

    params.append(str(current.id))
    conn.execute(
        f"UPDATE transactions SET {', '.join(updates)} WHERE id = ?",
        params,
    )
    return get_transaction(conn, str(current.id))


def delete_transaction(
    conn: duckdb.DuckDBPyConnection,
    txn_id: str,
) -> Transaction:
    """Soft-delete a transaction (sets is_deleted = TRUE)."""
    conn.execute(
        "UPDATE transactions SET is_deleted = TRUE, updated_at = ? WHERE id = ?",
        [datetime.utcnow().isoformat(), txn_id],
    )
    return get_transaction(conn, txn_id)


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _row_to_transaction(row: tuple) -> Transaction:
    """Map a DB row to a Transaction model."""
    tags_raw = row[15]
    try:
        tags = json.loads(tags_raw) if tags_raw else []
    except (json.JSONDecodeError, TypeError):
        tags = []

    attachments_raw = row[16]
    try:
        attachments = json.loads(attachments_raw) if attachments_raw else None
    except (json.JSONDecodeError, TypeError):
        attachments = None

    txn_date = row[9]
    if isinstance(txn_date, str):
        txn_date = date.fromisoformat(txn_date)

    return Transaction(
        id=row[0],
        type=TransactionType(row[1]),
        amount=Decimal(str(row[2])),
        currency=row[3],
        exchange_rate=Decimal(str(row[4])),
        converted_amount=Decimal(str(row[5])),
        account_id=row[6],
        to_account_id=row[7],
        category_id=row[8],
        date=txn_date,
        time=str(row[10]) if row[10] is not None else None,
        timezone=str(row[11]) if row[11] is not None else None,
        timestamp_unix=int(row[12]),
        payee=row[13],
        note=row[14],
        tags=tags,
        attachments=attachments,
        location_name=row[17],
        latitude=row[18],
        longitude=row[19],
        created_at=row[20],
        updated_at=row[21],
        is_deleted=bool(row[22]),
    )
