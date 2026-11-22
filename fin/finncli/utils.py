"""Output helpers: Rich console, tables, and JSON printing."""

from __future__ import annotations

import json
import os

from rich.console import Console
from rich.table import Table

# Respect NO_COLOR env var
_no_color = bool(os.environ.get("NO_COLOR"))
console = Console(no_color=_no_color, highlight=not _no_color)


def print_json(data) -> None:
    """Print data as indented JSON (machine-readable)."""
    console.print_json(json.dumps(data, default=str, indent=2))


def print_table(
    title: str,
    columns: list[tuple[str, str]],  # (header, style)
    rows: list[list[str]],
) -> None:
    """Render and print a Rich table."""
    table = Table(title=title, show_header=True, header_style="bold cyan")
    for header, style in columns:
        table.add_column(header, style=style)
    for row in rows:
        table.add_row(*row)
    console.print(table)


def success(msg: str) -> None:
    console.print(f"[bold green]✓[/bold green] {msg}")


def error(msg: str) -> None:
    console.print(f"[bold red]✗[/bold red] {msg}")


def warn(msg: str) -> None:
    console.print(f"[yellow]⚠[/yellow] {msg}")
