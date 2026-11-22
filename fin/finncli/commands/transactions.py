"""CLI commands for transaction management."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Optional

import typer

from finncli.utils import console, error, print_json, print_table, success
from finncore.accounts import get_last_created_account, list_accounts, resolve_account
from finncore.categories import list_categories, resolve_category
from finncore.categories_seed import get_default_category, seed_categories
from finncore.database import get_connection
from finncore.models import TransactionType
from finncore.transactions import (
    add_transaction,
    delete_transaction,
    edit_transaction,
    list_transactions,
)

CONTEXT_SETTINGS = {"help_option_names": ["-h", "--help"]}
app = typer.Typer(
    help="Manage transactions.",
    no_args_is_help=True,
    context_settings=CONTEXT_SETTINGS,
)


def _get_conn():
    conn = get_connection()
    seed_categories(conn)
    return conn


def complete_type(incomplete: str):
    types = [t.value for t in TransactionType]
    return [t for t in types if t.startswith(incomplete.lower())]


def complete_account(incomplete: str):
    try:
        conn = _get_conn()
        accounts = list_accounts(conn, include_archived=False)
        conn.close()
        return [a.name for a in accounts if a.name.lower().startswith(incomplete.lower())]
    except Exception:
        return []


def complete_category(incomplete: str):
    try:
        conn = _get_conn()
        cats = list_categories(conn, include_archived=False)
        conn.close()
        return [c.name for c in cats if c.name.lower().startswith(incomplete.lower())]
    except Exception:
        return []


@app.command("add", context_settings=CONTEXT_SETTINGS)
def transaction_add(
    type: Annotated[
        Optional[TransactionType],
        typer.Option(
            "--type",
            "-T",
            help="Transaction type: income, expense, transfer",
            autocompletion=complete_type,
        ),
    ] = None,
    amount: Annotated[
        Optional[float], typer.Option("--amount", "-a", help="Transaction amount")
    ] = None,
    currency: Annotated[
        Optional[str], typer.Option("--currency", "-c", help="ISO 4217 currency code")
    ] = None,
    account: Annotated[
        Optional[str],
        typer.Option(
            "--account",
            "-A",
            help="Source account (ID, prefix, or name)",
            autocompletion=complete_account,
        ),
    ] = None,
    to_account: Annotated[
        Optional[str],
        typer.Option(
            "--to-account",
            help="Destination account for transfer (ID or name)",
            autocompletion=complete_account,
        ),
    ] = None,
    category: Annotated[
        Optional[str],
        typer.Option(
            "--category",
            "-C",
            help="Category (ID, prefix, or name)",
            autocompletion=complete_category,
        ),
    ] = None,
    payee: Annotated[Optional[str], typer.Option("--payee", "-p", help="Payee name")] = None,
    note: Annotated[Optional[str], typer.Option("--note", "-n", help="Note or description")] = None,
    txn_date: Annotated[
        Optional[str],
        typer.Option("--date", "-d", help="Date (YYYY-MM-DD), defaults to system date"),
    ] = None,
    txn_time: Annotated[
        Optional[str], typer.Option("--time", help="Time (HH:MM:SS), defaults to system time")
    ] = None,
    tags: Annotated[Optional[str], typer.Option("--tags", help="Comma-separated tags")] = None,
    target_amount: Annotated[
        Optional[float], typer.Option("--target-amount", help="Manual converted amount override")
    ] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Add a new transaction (income, expense, or transfer)."""
    conn = _get_conn()

    # 1. Resolve Type (default: expense)
    if type is None:
        type = TransactionType.expense

    # 2. Resolve Amount
    if amount is None:
        amount = float(typer.prompt("Amount"))

    # 3. Resolve Account (default: last created)
    resolved_acc = None
    if account is not None:
        try:
            resolved_acc = resolve_account(conn, account)
        except ValueError as e:
            conn.close()
            error(str(e))
            raise typer.Exit(1)
    else:
        resolved_acc = get_last_created_account(conn)
        if resolved_acc is None:
            conn.close()
            error("No accounts found. Create an account first with: fin account add")
            raise typer.Exit(1)
        if not json_output:
            console.print(
                f"[dim]Account: using last created '{resolved_acc.name}' ({str(resolved_acc.id)[:8]})[/dim]"
            )

    account_id = str(resolved_acc.id)
    account_currency = resolved_acc.currency

    # 4. Resolve Currency (must match account currency)
    if currency is not None and currency.upper() != account_currency.upper():
        conn.close()
        error(
            f"Transaction currency '{currency.upper()}' does not match account '{resolved_acc.name}' currency '{account_currency.upper()}'."
        )
        raise typer.Exit(1)
    currency = account_currency

    # 5. Destination Account if transfer
    to_account_id = None
    if type == TransactionType.transfer:
        if to_account is None:
            to_account = typer.prompt("Destination account (name or ID)")
        try:
            resolved_to_acc = resolve_account(conn, to_account)
            to_account_id = str(resolved_to_acc.id)
        except ValueError as e:
            conn.close()
            error(str(e))
            raise typer.Exit(1)

    # 6. Resolve Category (default: 'Other' or 'Other Income')
    category_id = None
    if type != TransactionType.transfer:
        if category is not None:
            try:
                resolved_cat = resolve_category(conn, category)
                category_id = str(resolved_cat.id)
            except ValueError as e:
                conn.close()
                error(str(e))
                raise typer.Exit(1)
        else:
            default_cat = get_default_category(conn, txn_type=type.value)
            if default_cat:
                category_id, cat_name = default_cat
                if not json_output:
                    console.print(
                        f"[dim]Category: using default '{cat_name}' ({category_id[:8]})[/dim]"
                    )

    # 7. Date, Time, and Timezone handling
    now_local = datetime.now().astimezone()
    parsed_date: date
    if txn_date:
        parsed_date = date.fromisoformat(txn_date)
    else:
        parsed_date = now_local.date()

    if txn_time is None and txn_date is None:
        time_str = now_local.strftime("%H:%M:%S")
    elif txn_time is not None:
        time_str = txn_time
    else:
        time_str = "12:00:00"

    offset = now_local.strftime("%z")
    tz_str = f"{offset[:3]}:{offset[3:]}" if len(offset) == 5 else offset

    # 8. Single currency: exchange rate is 1.0, converted amount = amount
    tags_list = [t.strip() for t in tags.split(",")] if tags else []
    rate = Decimal("1")
    converted = Decimal(str(amount))

    txn = add_transaction(
        conn,
        type=type,
        amount=Decimal(str(amount)),
        currency=currency.upper(),
        account_id=account_id,
        txn_date=parsed_date,
        txn_time=time_str,
        timezone=tz_str,
        exchange_rate=rate,
        converted_amount=converted,
        to_account_id=to_account_id,
        category_id=category_id,
        payee=payee,
        note=note,
        tags=tags_list,
    )
    conn.close()

    if json_output:
        print_json(txn.model_dump())
    else:
        success(
            f"[bold]{type.value.capitalize()}[/bold] of [yellow]{amount:,.2f} {currency.upper()}[/yellow] "
            f"recorded on [cyan]{txn.date} {txn.time} {txn.timezone}[/cyan] (ID: {str(txn.id)[:8]}…)"
        )


@app.command("list", context_settings=CONTEXT_SETTINGS)
def transaction_list(
    account: Annotated[
        Optional[str], typer.Option("--account", "-A", help="Filter by account (ID or name)")
    ] = None,
    type: Annotated[
        Optional[TransactionType], typer.Option("--type", "-T", help="Filter by type")
    ] = None,
    category: Annotated[
        Optional[str], typer.Option("--category", "-C", help="Filter by category (ID or name)")
    ] = None,
    start_date: Annotated[
        Optional[str], typer.Option("--from", "-f", help="Start date YYYY-MM-DD")
    ] = None,
    end_date: Annotated[
        Optional[str], typer.Option("--to", "-t", help="End date YYYY-MM-DD")
    ] = None,
    limit: Annotated[int, typer.Option("--limit", "-l", help="Max rows to show")] = 50,
    offset: Annotated[int, typer.Option("--offset", help="Row offset")] = 0,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """List transactions with optional filters."""
    start = date.fromisoformat(start_date) if start_date else None
    end = date.fromisoformat(end_date) if end_date else None

    conn = _get_conn()
    account_id = None
    if account:
        try:
            account_id = str(resolve_account(conn, account).id)
        except ValueError as e:
            conn.close()
            error(str(e))
            raise typer.Exit(1)

    category_id = None
    if category:
        try:
            category_id = str(resolve_category(conn, category).id)
        except ValueError as e:
            conn.close()
            error(str(e))
            raise typer.Exit(1)

    txns = list_transactions(
        conn,
        account_id=account_id,
        type=type,
        category_id=category_id,
        start_date=start,
        end_date=end,
        limit=limit,
        offset=offset,
    )
    conn.close()

    if json_output:
        print_json([t.model_dump() for t in txns])
        return

    if not txns:
        console.print("[dim]No transactions found.[/dim]")
        return

    rows = [
        [
            str(t.id)[:8],
            f"{t.date} {t.time or ''}",
            t.type.value,
            f"{t.amount:,.2f} {t.currency}",
            f"{t.converted_amount:,.2f}",
            t.payee or "",
            t.note or "",
        ]
        for t in txns
    ]
    print_table(
        f"Transactions ({len(txns)} shown)",
        [
            ("ID", "dim"),
            ("Date / Time", "cyan"),
            ("Type", "bold"),
            ("Amount", "yellow"),
            ("Converted", "green"),
            ("Payee", ""),
            ("Note", "dim"),
        ],
        rows,
    )


@app.command("edit", context_settings=CONTEXT_SETTINGS)
def transaction_edit(
    txn_id: Annotated[str, typer.Argument(help="Transaction ID")],
    amount: Annotated[Optional[float], typer.Option("--amount", "-a", help="New amount")] = None,
    currency: Annotated[
        Optional[str], typer.Option("--currency", "-c", help="New currency")
    ] = None,
    category: Annotated[
        Optional[str], typer.Option("--category", "-C", help="New category (ID or name)")
    ] = None,
    payee: Annotated[Optional[str], typer.Option("--payee", "-p", help="New payee")] = None,
    note: Annotated[Optional[str], typer.Option("--note", "-n", help="New note")] = None,
    txn_date: Annotated[
        Optional[str], typer.Option("--date", "-d", help="New date YYYY-MM-DD")
    ] = None,
    txn_time: Annotated[Optional[str], typer.Option("--time", help="New time HH:MM:SS")] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Edit a transaction."""
    conn = _get_conn()
    cat_id = None
    if category:
        try:
            cat_id = str(resolve_category(conn, category).id)
        except ValueError as e:
            conn.close()
            error(str(e))
            raise typer.Exit(1)

    try:
        txn = edit_transaction(
            conn,
            txn_id=txn_id,
            amount=Decimal(str(amount)) if amount is not None else None,
            currency=currency,
            category_id=cat_id,
            payee=payee,
            note=note,
            txn_date=date.fromisoformat(txn_date) if txn_date else None,
            txn_time=txn_time,
        )
        conn.close()
    except ValueError as e:
        conn.close()
        error(str(e))
        raise typer.Exit(1)

    if json_output:
        print_json(txn.model_dump())
    else:
        success(f"Transaction [bold]{str(txn.id)[:8]}…[/bold] updated.")


@app.command("delete", context_settings=CONTEXT_SETTINGS)
def transaction_delete(
    txn_id: Annotated[str, typer.Argument(help="Transaction ID")],
    dry_run: Annotated[bool, typer.Option("--dry-run", help="Preview without executing")] = False,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Soft-delete a transaction."""
    if dry_run:
        console.print(f"[dim][dry-run] Would delete transaction {txn_id}[/dim]")
        return

    conn = _get_conn()
    try:
        txn = delete_transaction(conn, txn_id=txn_id)
        conn.close()
    except ValueError as e:
        conn.close()
        error(str(e))
        raise typer.Exit(1)

    if json_output:
        print_json(txn.model_dump())
    else:
        success(f"Transaction [bold]{str(txn.id)[:8]}…[/bold] deleted (soft).")
