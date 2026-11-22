"""Account CRUD operations."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Optional

import duckdb

from finncore.models import Account, AccountType


def create_account(
    conn: duckdb.DuckDBPyConnection,
    name: str,
    type: AccountType,
    currency: str,
    initial_balance: Decimal = Decimal("0"),
    color: Optional[str] = None,
    icon: Optional[str] = None,
    note: Optional[str] = None,
) -> Account:
    """Insert a new account and return the Account model."""
    account_id = str(uuid.uuid4())
    conn.execute(
        """
        INSERT INTO accounts (id, name, type, currency, initial_balance, color, icon, note, archived)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, FALSE)
        """,
        [account_id, name, type.value, currency.upper(), str(initial_balance), color, icon, note],
    )
    return get_account(conn, account_id)


def get_account(conn: duckdb.DuckDBPyConnection, account_id: str) -> Account:
    """Fetch a single account by ID (without balance computation)."""
    row = conn.execute(
        "SELECT id, name, type, currency, initial_balance, color, icon, note, archived, created_at "
        "FROM accounts WHERE id = ?",
        [account_id],
    ).fetchone()
    if row is None:
        raise ValueError(f"Account '{account_id}' not found")
    return _row_to_account(row)


def get_last_created_account(conn: duckdb.DuckDBPyConnection) -> Optional[Account]:
    """Return the most recently created non-archived account, or None if no accounts exist."""
    row = conn.execute(
        "SELECT id, name, type, currency, initial_balance, color, icon, note, archived, created_at "
        "FROM accounts WHERE archived = FALSE ORDER BY created_at DESC LIMIT 1"
    ).fetchone()
    if row is None:
        return None
    return _row_to_account(row)


def list_accounts(
    conn: duckdb.DuckDBPyConnection,
    include_archived: bool = False,
) -> list[Account]:
    """
    List accounts with computed balance.

    balance = initial_balance
              + SUM(income converted_amounts)
              - SUM(expense converted_amounts)
              + SUM(transfer-in converted_amounts)   [to_account_id = account]
              - SUM(transfer-out converted_amounts)  [account_id = account, type=transfer]
    """
    where = "" if include_archived else "WHERE a.archived = FALSE"
    rows = conn.execute(
        f"""
        SELECT
            a.id,
            a.name,
            a.type,
            a.currency,
            a.initial_balance,
            a.color,
            a.icon,
            a.note,
            a.archived,
            a.created_at,
            COALESCE(a.initial_balance, 0)
            + COALESCE(SUM(CASE
                WHEN t.type = 'income'   AND t.account_id = a.id THEN t.converted_amount
                WHEN t.type = 'transfer' AND t.to_account_id = a.id THEN t.converted_amount
                ELSE 0
              END), 0)
            - COALESCE(SUM(CASE
                WHEN t.type = 'expense'  AND t.account_id = a.id THEN t.converted_amount
                WHEN t.type = 'transfer' AND t.account_id = a.id THEN t.converted_amount
                ELSE 0
              END), 0) AS balance
        FROM accounts a
        LEFT JOIN transactions t
            ON (t.account_id = a.id OR t.to_account_id = a.id)
            AND t.is_deleted = FALSE
        {where}
        GROUP BY a.id, a.name, a.type, a.currency, a.initial_balance,
                 a.color, a.icon, a.note, a.archived, a.created_at
        ORDER BY a.created_at ASC
        """
    ).fetchall()
    return [_row_to_account_with_balance(r) for r in rows]


def edit_account(
    conn: duckdb.DuckDBPyConnection,
    account_id: str,
    name: Optional[str] = None,
    color: Optional[str] = None,
    icon: Optional[str] = None,
    note: Optional[str] = None,
    currency: Optional[str] = None,
    initial_balance: Optional[Decimal] = None,
) -> Account:
    """Update mutable fields of an account."""
    updates: list[str] = []
    params: list = []
    if name is not None:
        updates.append("name = ?")
        params.append(name)
    if color is not None:
        updates.append("color = ?")
        params.append(color)
    if icon is not None:
        updates.append("icon = ?")
        params.append(icon)
    if note is not None:
        updates.append("note = ?")
        params.append(note)
    if currency is not None:
        updates.append("currency = ?")
        params.append(currency.upper())
    if initial_balance is not None:
        updates.append("initial_balance = ?")
        params.append(str(initial_balance))

    if not updates:
        return get_account(conn, account_id)

    params.append(account_id)
    conn.execute(
        f"UPDATE accounts SET {', '.join(updates)} WHERE id = ?",
        params,
    )
    return get_account(conn, account_id)


def archive_account(
    conn: duckdb.DuckDBPyConnection,
    account_id: str,
    archived: bool = True,
) -> Account:
    """Archive (or unarchive) an account."""
    conn.execute(
        "UPDATE accounts SET archived = ? WHERE id = ?",
        [archived, account_id],
    )
    return get_account(conn, account_id)


def resolve_account(conn: duckdb.DuckDBPyConnection, query: str) -> Account:
    """
    Resolve an account by ID, prefix, or case-insensitive name.
    Raises ValueError if not found or ambiguous.
    """
    raw = query.strip()
    if not raw:
        raise ValueError("Account identifier cannot be empty")

    # 1. Exact ID match
    row = conn.execute(
        "SELECT id, name, type, currency, initial_balance, color, icon, note, archived, created_at "
        "FROM accounts WHERE id = ?",
        [raw],
    ).fetchone()
    if row:
        return _row_to_account(row)

    # 2. Prefix match
    prefix_rows = conn.execute(
        "SELECT id, name, type, currency, initial_balance, color, icon, note, archived, created_at "
        "FROM accounts WHERE id LIKE ? AND archived = FALSE",
        [f"{raw}%"],
    ).fetchall()
    if len(prefix_rows) == 1:
        return _row_to_account(prefix_rows[0])
    elif len(prefix_rows) > 1:
        cands = ", ".join(f"{r[1]} ({r[0][:8]})" for r in prefix_rows[:5])
        raise ValueError(f"Ambiguous account ID prefix '{raw}'. Candidates: {cands}")

    # 3. Exact name match (case-insensitive)
    name_rows = conn.execute(
        "SELECT id, name, type, currency, initial_balance, color, icon, note, archived, created_at "
        "FROM accounts WHERE LOWER(name) = LOWER(?) AND archived = FALSE",
        [raw],
    ).fetchall()
    if len(name_rows) == 1:
        return _row_to_account(name_rows[0])

    # 4. Substring match
    sub_rows = conn.execute(
        "SELECT id, name, type, currency, initial_balance, color, icon, note, archived, created_at "
        "FROM accounts WHERE LOWER(name) LIKE ? AND archived = FALSE",
        [f"%{raw.lower()}%"],
    ).fetchall()
    if len(sub_rows) == 1:
        return _row_to_account(sub_rows[0])
    elif len(sub_rows) > 1:
        cands = ", ".join(f"{r[1]} ({r[0][:8]})" for r in sub_rows[:5])
        raise ValueError(f"Multiple accounts match '{raw}': {cands}")

    raise ValueError(f"Account '{raw}' not found. Run 'fin account list' to view accounts.")


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _row_to_account(row: tuple) -> Account:
    """Map a DB row (without balance) to an Account."""
    return Account(
        id=row[0],
        name=row[1],
        type=AccountType(row[2]),
        currency=row[3],
        initial_balance=Decimal(str(row[4])),
        color=row[5],
        icon=row[6],
        note=row[7],
        archived=bool(row[8]),
        created_at=row[9],
    )


def _row_to_account_with_balance(row: tuple) -> Account:
    """Map a DB row (with balance as last column) to an Account."""
    acct = Account(
        id=row[0],
        name=row[1],
        type=AccountType(row[2]),
        currency=row[3],
        initial_balance=Decimal(str(row[4])),
        color=row[5],
        icon=row[6],
        note=row[7],
        archived=bool(row[8]),
        created_at=row[9],
        balance=Decimal(str(row[10])) if row[10] is not None else Decimal(str(row[4])),
    )
    return acct
