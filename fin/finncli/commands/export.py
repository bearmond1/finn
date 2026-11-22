"""CLI commands for data export."""

from __future__ import annotations

from pathlib import Path
from typing import Annotated, Optional

import typer

from finncli.utils import error, print_json, success
from finncore.categories_seed import seed_categories
from finncore.database import get_connection
from finncore.exports import export_csv, export_json, export_parquet

CONTEXT_SETTINGS = {"help_option_names": ["-h", "--help"]}
app = typer.Typer(
    help="Export transaction data.",
    no_args_is_help=True,
    context_settings=CONTEXT_SETTINGS,
)


def _get_conn():
    conn = get_connection()
    seed_categories(conn)
    return conn


@app.command("csv", context_settings=CONTEXT_SETTINGS)
def export_to_csv(
    output: Annotated[
        Optional[Path], typer.Option("--output", "-o", help="Output file path")
    ] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output result as JSON")] = False,
) -> None:
    """Export transactions to a CSV file."""
    if output is None:
        output = Path("transactions.csv")

    conn = _get_conn()
    try:
        count = export_csv(conn, output)
        conn.close()
    except Exception as e:
        conn.close()
        error(f"Export failed: {e}")
        raise typer.Exit(1)

    if json_output:
        print_json({"format": "csv", "output": str(output), "rows": count})
    else:
        success(f"Exported [bold]{count}[/bold] transactions to [cyan]{output}[/cyan]")


@app.command("json", context_settings=CONTEXT_SETTINGS)
def export_to_json(
    output: Annotated[
        Optional[Path], typer.Option("--output", "-o", help="Output file path")
    ] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output result as JSON")] = False,
) -> None:
    """Export transactions to a JSON file."""
    if output is None:
        output = Path("transactions.json")

    conn = _get_conn()
    try:
        count = export_json(conn, output)
        conn.close()
    except Exception as e:
        conn.close()
        error(f"Export failed: {e}")
        raise typer.Exit(1)

    if json_output:
        print_json({"format": "json", "output": str(output), "rows": count})
    else:
        success(f"Exported [bold]{count}[/bold] transactions to [cyan]{output}[/cyan]")


@app.command("parquet", context_settings=CONTEXT_SETTINGS)
def export_to_parquet(
    output: Annotated[
        Optional[Path], typer.Option("--output", "-o", help="Output file path")
    ] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output result as JSON")] = False,
) -> None:
    """Export transactions to a Parquet file."""
    if output is None:
        output = Path("transactions.parquet")

    conn = _get_conn()
    try:
        count = export_parquet(conn, output)
        conn.close()
    except Exception as e:
        conn.close()
        error(f"Export failed: {e}")
        raise typer.Exit(1)

    if json_output:
        print_json({"format": "parquet", "output": str(output), "rows": count})
    else:
        success(f"Exported [bold]{count}[/bold] transactions to [cyan]{output}[/cyan]")
