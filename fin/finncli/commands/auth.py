"""CLI commands for authentication."""

from __future__ import annotations

from typing import Annotated, Optional

import httpx
import typer

from finncli.config import (
    get_auth_token,
    get_server_url,
    set_auth_token,
    set_server_url,
)
from finncli.utils import console, error, print_json, success, warn

CONTEXT_SETTINGS = {"help_option_names": ["-h", "--help"]}
app = typer.Typer(
    help="Manage authentication and server connection.",
    no_args_is_help=True,
    context_settings=CONTEXT_SETTINGS,
)


@app.command("register", context_settings=CONTEXT_SETTINGS)
def auth_register(
    email: Annotated[Optional[str], typer.Option("--email", "-e", help="Account email")] = None,
    password: Annotated[
        Optional[str], typer.Option("--password", "-p", help="Account password")
    ] = None,
    server: Annotated[Optional[str], typer.Option("--server", "-s", help="Server URL")] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Register a new account on the Finn server."""
    if server:
        set_server_url(server)
    server_url = get_server_url()

    if not email:
        email = typer.prompt("Email")
    if not password:
        password = typer.prompt("Password", hide_input=True)

    try:
        resp = httpx.post(
            f"{server_url}/api/v1/auth/register",
            json={"email": email, "password": password},
            timeout=10.0,
        )
        if resp.status_code == 201:
            data = resp.json()
            set_auth_token(data["access_token"], email=data["email"])
            if json_output:
                print_json(data)
            else:
                success(f"Registered and logged in as [bold]{email}[/bold] on {server_url}")
        else:
            detail = resp.json().get("detail", resp.text)
            error(f"Registration failed ({resp.status_code}): {detail}")
            raise typer.Exit(1)
    except httpx.RequestError as e:
        error(f"Could not connect to server at {server_url}: {e}")
        raise typer.Exit(1)


@app.command("login", context_settings=CONTEXT_SETTINGS)
def auth_login(
    email: Annotated[Optional[str], typer.Option("--email", "-e", help="Account email")] = None,
    password: Annotated[
        Optional[str], typer.Option("--password", "-p", help="Account password")
    ] = None,
    server: Annotated[Optional[str], typer.Option("--server", "-s", help="Server URL")] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Log in to the Finn server."""
    if server:
        set_server_url(server)
    server_url = get_server_url()

    if not email:
        email = typer.prompt("Email")
    if not password:
        password = typer.prompt("Password", hide_input=True)

    try:
        resp = httpx.post(
            f"{server_url}/api/v1/auth/login",
            json={"email": email, "password": password},
            timeout=10.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            set_auth_token(data["access_token"], email=data["email"])
            if json_output:
                print_json(data)
            else:
                success(f"Logged in as [bold]{email}[/bold] on {server_url}")
        else:
            detail = resp.json().get("detail", resp.text)
            error(f"Login failed ({resp.status_code}): {detail}")
            raise typer.Exit(1)
    except httpx.RequestError as e:
        error(f"Could not connect to server at {server_url}: {e}")
        raise typer.Exit(1)


@app.command("logout", context_settings=CONTEXT_SETTINGS)
def auth_logout(
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Log out and remove stored token."""
    set_auth_token(None)
    if json_output:
        print_json({"status": "logged_out"})
    else:
        success("Logged out successfully.")


@app.command("whoami", context_settings=CONTEXT_SETTINGS)
def auth_whoami(
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Check current authentication status and user details."""
    token = get_auth_token()
    server_url = get_server_url()

    if not token:
        if json_output:
            print_json({"authenticated": False, "server_url": server_url})
        else:
            warn(f"Not logged in. Use [bold]finn auth login[/bold]. (Server: {server_url})")
        return

    try:
        resp = httpx.get(
            f"{server_url}/api/v1/auth/me",
            headers={"Authorization": f"Bearer {token}"},
            timeout=10.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            data["server_url"] = server_url
            if json_output:
                print_json(data)
            else:
                console.print(f"Logged in as: [bold green]{data['email']}[/bold green]")
                console.print(f"User ID: [cyan]{data['id']}[/cyan]")
                console.print(f"Server: [dim]{server_url}[/dim]")
        else:
            warn(f"Token invalid or expired ({resp.status_code}). Please re-login.")
    except httpx.RequestError as e:
        error(f"Could not contact server at {server_url}: {e}")


@app.command("server", context_settings=CONTEXT_SETTINGS)
def auth_server(
    url: Annotated[Optional[str], typer.Argument(help="New server URL")] = None,
) -> None:
    """View or update the server URL."""
    if url:
        set_server_url(url)
        success(f"Server URL updated to: {get_server_url()}")
    else:
        console.print(f"Current server URL: [bold cyan]{get_server_url()}[/bold cyan]")
