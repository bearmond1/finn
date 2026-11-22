"""CLI commands for account management."""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated, Optional

import typer

from finncli.utils import console, error, print_json, print_table, success
from finncore.accounts import (
    archive_account,
    create_account,
    edit_account,
    list_accounts,
    resolve_account,
)
from finncore.categories_seed import seed_categories
from finncore.database import get_connection
from finncore.models import AccountType

CONTEXT_SETTINGS = {"help_option_names": ["-h", "--help"]}
app = typer.Typer(
    help="Manage accounts.",
    no_args_is_help=True,
    context_settings=CONTEXT_SETTINGS,
)


def _get_conn():
    conn = get_connection()
    seed_categories(conn)
    return conn


def complete_account_type(incomplete: str):
    types = [t.value for t in AccountType]
    return [t for t in types if t.startswith(incomplete.lower())]


def complete_currency(incomplete: str):
    common = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY", "CHF", "CNY", "INR", "BRL"]
    return [c for c in common if c.startswith(incomplete.upper())]


@app.command("add", context_settings=CONTEXT_SETTINGS)
def account_add(
    name: Annotated[Optional[str], typer.Option("--name", "-n", help="Account name")] = None,
    type: Annotated[
        Optional[AccountType],
        typer.Option("--type", "-t", help="Account type", autocompletion=complete_account_type),
    ] = None,
    currency: Annotated[
        Optional[str],
        typer.Option(
            "--currency", "-c", help="ISO 4217 currency code", autocompletion=complete_currency
        ),
    ] = None,
    initial_balance: Annotated[
        float, typer.Option("--initial-balance", "-b", help="Opening balance")
    ] = 0.0,
    color: Annotated[
        Optional[str], typer.Option("--color", help="Hex color (e.g. #FF5733)")
    ] = None,
    icon: Annotated[Optional[str], typer.Option("--icon", help="Emoji or icon name")] = None,
    note: Annotated[
        Optional[str], typer.Option("--note", "-N", help="Optional account note")
    ] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Add a new account."""
    if name is None:
        name = typer.prompt("Account name")
    if type is None:
        type_str = typer.prompt(
            "Account type",
            default="checking",
            show_choices=True,
        )
        type = AccountType(type_str)
    if currency is None:
        currency = typer.prompt("Currency (ISO 4217)", default="USD")

    conn = _get_conn()
    account = create_account(
        conn,
        name=name,
        type=type,
        currency=currency.upper(),
        initial_balance=Decimal(str(initial_balance)),
        color=color,
        icon=icon,
        note=note,
    )
    conn.close()

    if json_output:
        print_json(account.model_dump())
    else:
        success(f"Account [bold]{account.name}[/bold] created (ID: {account.id})")


@app.command("list", context_settings=CONTEXT_SETTINGS)
def account_list(
    all: Annotated[bool, typer.Option("--all", "-a", help="Include archived accounts")] = False,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """List all accounts with current balances."""
    conn = _get_conn()
    accounts = list_accounts(conn, include_archived=all)
    conn.close()

    if json_output:
        print_json([a.model_dump() for a in accounts])
        return

    if not accounts:
        console.print(
            "[dim]No accounts found. Use [bold]fin account add[/bold] to create one.[/dim]"
        )
        return

    rows = [
        [
            str(a.id)[:8],
            a.icon or "",
            a.name,
            a.type.value,
            a.currency,
            f"{a.balance:,.2f}" if a.balance is not None else f"{a.initial_balance:,.2f}",
            a.note or "",
            "[dim]archived[/dim]" if a.archived else "active",
        ]
        for a in accounts
    ]
    print_table(
        "Accounts",
        [
            ("ID", "dim"),
            ("", ""),
            ("Name", "bold"),
            ("Type", "cyan"),
            ("Currency", "green"),
            ("Balance", "yellow"),
            ("Note", "dim"),
            ("Status", "dim"),
        ],
        rows,
    )


@app.command("edit", context_settings=CONTEXT_SETTINGS)
def account_edit(
    account: Annotated[str, typer.Argument(help="Account ID, prefix, or name")],
    name: Annotated[Optional[str], typer.Option("--name", "-n", help="New name")] = None,
    color: Annotated[Optional[str], typer.Option("--color", help="New color")] = None,
    icon: Annotated[Optional[str], typer.Option("--icon", help="New icon")] = None,
    note: Annotated[Optional[str], typer.Option("--note", "-N", help="New note")] = None,
    currency: Annotated[
        Optional[str], typer.Option("--currency", "-c", help="New currency")
    ] = None,
    initial_balance: Annotated[
        Optional[float], typer.Option("--initial-balance", "-b", help="New opening balance")
    ] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Edit an account's details."""
    conn = _get_conn()
    try:
        resolved = resolve_account(conn, account)
        updated = edit_account(
            conn,
            account_id=str(resolved.id),
            name=name,
            color=color,
            icon=icon,
            note=note,
            currency=currency,
            initial_balance=Decimal(str(initial_balance)) if initial_balance is not None else None,
        )
        conn.close()
    except ValueError as e:
        conn.close()
        error(str(e))
        raise typer.Exit(1)

    if json_output:
        print_json(updated.model_dump())
    else:
        success(f"Account [bold]{updated.name}[/bold] updated.")


@app.command("archive", context_settings=CONTEXT_SETTINGS)
def account_archive(
    account: Annotated[str, typer.Argument(help="Account ID, prefix, or name")],
    unarchive: Annotated[bool, typer.Option("--unarchive", help="Unarchive instead")] = False,
    dry_run: Annotated[bool, typer.Option("--dry-run", help="Preview without executing")] = False,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Archive (or unarchive) an account."""
    action = "unarchive" if unarchive else "archive"
    conn = _get_conn()
    try:
        resolved = resolve_account(conn, account)
        if dry_run:
            console.print(
                f"[dim][dry-run] Would {action} account {resolved.name} ({resolved.id})[/dim]"
            )
            conn.close()
            return

        updated = archive_account(conn, account_id=str(resolved.id), archived=not unarchive)
        conn.close()
    except ValueError as e:
        conn.close()
        error(str(e))
        raise typer.Exit(1)

    if json_output:
        print_json(updated.model_dump())
    else:
        success(f"Account [bold]{updated.name}[/bold] {'unarchived' if unarchive else 'archived'}.")
