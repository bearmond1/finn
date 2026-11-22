"""CLI commands for cloud sync."""

from __future__ import annotations

import json
from typing import Annotated

import httpx
import typer

from finncli.config import (
    get_auth_token,
    get_device_id,
    get_last_sync_at,
    get_server_url,
    set_last_sync_at,
)
from finncli.utils import console, error, print_json, success, warn
from finncore.categories_seed import seed_categories
from finncore.database import get_connection

CONTEXT_SETTINGS = {"help_option_names": ["-h", "--help"]}
app = typer.Typer(
    help="Cloud sync operations (push and pull).",
    no_args_is_help=True,
    context_settings=CONTEXT_SETTINGS,
)


def _get_auth_headers() -> dict[str, str]:
    token = get_auth_token()
    if not token:
        error("Not logged in. Run 'finn auth login' or 'finn auth register' first.")
        raise typer.Exit(1)
    return {"Authorization": f"Bearer {token}"}


@app.command("push", context_settings=CONTEXT_SETTINGS)
def sync_push(
    force: Annotated[
        bool, typer.Option("--force", "-f", help="Force push, overwriting cross-device conflict")
    ] = False,
    json_output: Annotated[bool, typer.Option("--json", help="Output result as JSON")] = False,
) -> None:
    """Upload local changes to the cloud server."""
    server_url = get_server_url()
    headers = _get_auth_headers()
    device_id = get_device_id()

    conn = get_connection()
    seed_categories(conn)

    # 1. Collect accounts
    acct_rows = conn.execute(
        """
        SELECT id, name, type, currency, initial_balance, color, icon, note, archived, created_at
        FROM accounts
        """
    ).fetchall()
    accounts = [
        {
            "id": str(r[0]),
            "name": r[1],
            "type": r[2],
            "currency": r[3],
            "initial_balance": float(r[4]),
            "color": r[5],
            "icon": r[6],
            "note": r[7],
            "archived": bool(r[8]),
            "created_at": r[9].isoformat() if hasattr(r[9], "isoformat") else str(r[9]),
        }
        for r in acct_rows
    ]

    # 2. Collect categories
    cat_rows = conn.execute(
        """
        SELECT id, name, parent_id, icon, color, is_system, archived
        FROM categories
        """
    ).fetchall()
    categories = [
        {
            "id": str(r[0]),
            "name": r[1],
            "parent_id": str(r[2]) if r[2] else None,
            "icon": r[3],
            "color": r[4],
            "is_system": bool(r[5]),
            "archived": bool(r[6]),
        }
        for r in cat_rows
    ]

    # 3. Collect transactions
    txn_rows = conn.execute(
        """
        SELECT id, type, amount, currency, exchange_rate, converted_amount,
               account_id, to_account_id, category_id,
               date, time, timezone, timestamp_unix, payee, note,
               tags, attachments, location_name, latitude, longitude,
               created_at, updated_at, is_deleted
        FROM transactions
        """
    ).fetchall()

    def _parse_json(val, default):
        if not val:
            return default
        try:
            return json.loads(val)
        except Exception:
            return default

    transactions = [
        {
            "id": str(r[0]),
            "type": r[1],
            "amount": float(r[2]),
            "currency": r[3],
            "exchange_rate": float(r[4]),
            "converted_amount": float(r[5]),
            "account_id": str(r[6]),
            "to_account_id": str(r[7]) if r[7] else None,
            "category_id": str(r[8]) if r[8] else None,
            "date": r[9].isoformat() if hasattr(r[9], "isoformat") else str(r[9]),
            "time": str(r[10]) if r[10] else None,
            "timezone": str(r[11]) if r[11] else None,
            "timestamp_unix": int(r[12]),
            "payee": r[13],
            "note": r[14],
            "tags": _parse_json(r[15], []),
            "attachments": _parse_json(r[16], None),
            "location_name": r[17],
            "latitude": r[18],
            "longitude": r[19],
            "created_at": r[20].isoformat() if hasattr(r[20], "isoformat") else str(r[20]),
            "updated_at": r[21].isoformat() if hasattr(r[21], "isoformat") else str(r[21]),
            "is_deleted": bool(r[22]),
        }
        for r in txn_rows
    ]
    conn.close()

    payload = {
        "device_id": device_id,
        "force": force,
        "accounts": accounts,
        "categories": categories,
        "transactions": transactions,
    }

    try:
        resp = httpx.post(
            f"{server_url}/api/v1/sync/push",
            headers=headers,
            json=payload,
            timeout=30.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            set_last_sync_at(data["server_push_at"])
            if json_output:
                print_json(data)
            else:
                success(
                    f"Push complete: {data['pushed_accounts']} accounts, "
                    f"{data['pushed_categories']} categories, "
                    f"{data['pushed_transactions']} transactions pushed to {server_url}"
                )
        elif resp.status_code == 409:
            detail = resp.json().get("detail", resp.text)
            warn(f"Push rejected: {detail}")
            raise typer.Exit(1)
        else:
            detail = resp.json().get("detail", resp.text)
            error(f"Push failed ({resp.status_code}): {detail}")
            raise typer.Exit(1)
    except httpx.RequestError as e:
        error(f"Could not connect to server at {server_url}: {e}")
        raise typer.Exit(1)


@app.command("pull", context_settings=CONTEXT_SETTINGS)
def sync_pull(
    full: Annotated[
        bool, typer.Option("--full", help="Full download & restore into local DB")
    ] = False,
    json_output: Annotated[bool, typer.Option("--json", help="Output result as JSON")] = False,
) -> None:
    """Download changes from the cloud server into the local database."""
    server_url = get_server_url()
    headers = _get_auth_headers()
    device_id = get_device_id()
    since = None if full else get_last_sync_at()

    payload = {
        "device_id": device_id,
        "since": since,
        "full": full,
    }

    try:
        resp = httpx.post(
            f"{server_url}/api/v1/sync/pull",
            headers=headers,
            json=payload,
            timeout=30.0,
        )
        if resp.status_code != 200:
            detail = resp.json().get("detail", resp.text)
            error(f"Pull failed ({resp.status_code}): {detail}")
            raise typer.Exit(1)

        data = resp.json()
    except httpx.RequestError as e:
        error(f"Could not connect to server at {server_url}: {e}")
        raise typer.Exit(1)

    accounts = data.get("accounts", [])
    categories = data.get("categories", [])
    transactions = data.get("transactions", [])

    conn = get_connection()
    if full:
        # Full restore: clear tables first
        conn.execute("DELETE FROM transactions")
        conn.execute("DELETE FROM categories")
        conn.execute("DELETE FROM accounts")

    # Upsert accounts (OD-4: local write)
    for a in accounts:
        conn.execute(
            """
            INSERT OR REPLACE INTO accounts (
                id, name, type, currency, initial_balance, color, icon, note, archived, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                a["id"],
                a["name"],
                a["type"],
                a["currency"],
                str(a["initial_balance"]),
                a.get("color"),
                a.get("icon"),
                a.get("note"),
                bool(a.get("archived", False)),
                a["created_at"],
            ],
        )

    # Upsert categories
    for c in categories:
        conn.execute(
            """
            INSERT OR REPLACE INTO categories (
                id, name, parent_id, icon, color, is_system, archived
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            [
                c["id"],
                c["name"],
                c.get("parent_id"),
                c.get("icon"),
                c.get("color"),
                bool(c.get("is_system", False)),
                bool(c.get("archived", False)),
            ],
        )

    # Upsert transactions
    for t in transactions:
        tags_json = json.dumps(t.get("tags") or [])
        attachments_json = json.dumps(t.get("attachments")) if t.get("attachments") else None
        conn.execute(
            """
            INSERT OR REPLACE INTO transactions (
                id, type, amount, currency, exchange_rate, converted_amount,
                account_id, to_account_id, category_id,
                date, time, timezone, timestamp_unix, payee, note,
                tags, attachments, location_name, latitude, longitude,
                created_at, updated_at, is_deleted
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                t["id"],
                t["type"],
                str(t["amount"]),
                t["currency"],
                str(t["exchange_rate"]),
                str(t["converted_amount"]),
                t["account_id"],
                t.get("to_account_id"),
                t.get("category_id"),
                t["date"],
                t.get("time"),
                t.get("timezone"),
                t["timestamp_unix"],
                t.get("payee"),
                t.get("note"),
                tags_json,
                attachments_json,
                t.get("location_name"),
                t.get("latitude"),
                t.get("longitude"),
                t["created_at"],
                t["updated_at"],
                bool(t.get("is_deleted", False)),
            ],
        )

    conn.close()
    set_last_sync_at(data["server_time"])

    if json_output:
        print_json(
            {
                "status": "ok",
                "pulled_accounts": len(accounts),
                "pulled_categories": len(categories),
                "pulled_transactions": len(transactions),
                "server_time": data["server_time"],
            }
        )
    else:
        success(
            f"Pull complete ({'full restore' if full else 'incremental'}): "
            f"{len(accounts)} accounts, {len(categories)} categories, "
            f"{len(transactions)} transactions written to local DB"
        )


@app.command("status", context_settings=CONTEXT_SETTINGS)
def sync_status(
    json_output: Annotated[bool, typer.Option("--json", help="Output result as JSON")] = False,
) -> None:
    """View current device ID, sync history, and server sync state."""
    server_url = get_server_url()
    token = get_auth_token()
    device_id = get_device_id()
    last_sync = get_last_sync_at()

    remote_state = None
    if token:
        try:
            resp = httpx.get(
                f"{server_url}/api/v1/sync/status",
                params={"device_id": device_id},
                headers={"Authorization": f"Bearer {token}"},
                timeout=5.0,
            )
            if resp.status_code == 200:
                remote_state = resp.json()
        except Exception:
            pass

    status_data = {
        "device_id": device_id,
        "server_url": server_url,
        "authenticated": bool(token),
        "last_local_sync": last_sync,
        "server_sync_state": remote_state,
    }

    if json_output:
        print_json(status_data)
        return

    console.print(f"Device ID: [bold cyan]{device_id}[/bold cyan]")
    console.print(f"Server URL: [cyan]{server_url}[/cyan]")
    console.print(
        f"Auth status: {'[green]Logged in[/green]' if token else '[dim red]Not logged in[/dim red]'}"
    )
    console.print(f"Last sync time: [yellow]{last_sync or 'Never'}[/yellow]")
    if remote_state:
        last_dev = remote_state.get("last_push_device_id")
        last_at = remote_state.get("last_push_at")
        console.print(
            f"Server last push from: [dim]{last_dev or 'None'}[/dim] at [dim]{last_at or 'None'}[/dim]"
        )
        if last_dev and last_dev != device_id:
            warn(
                f"Warning: Server was last updated by a different device ({last_dev[:8]}...). Pull first!"
            )
