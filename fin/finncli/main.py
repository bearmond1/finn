"""Typer root app for fin CLI."""
from __future__ import annotations

import typer

from finncli.commands import accounts, categories, transactions, export as export_cmd

CONTEXT_SETTINGS = {"help_option_names": ["-h", "--help"]}

app = typer.Typer(
    name="finn",
    help="Personal Finance CLI — manage accounts, categories, and transactions.",
    add_completion=True,
    no_args_is_help=True,
    context_settings=CONTEXT_SETTINGS,
)

app.add_typer(accounts.app, name="account", help="Manage accounts.")
app.add_typer(categories.app, name="category", help="Manage categories.")
app.add_typer(transactions.app, name="transaction", help="Manage transactions.")
app.add_typer(export_cmd.app, name="export", help="Export data.")


if __name__ == "__main__":
    app()
