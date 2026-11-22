"""CLI commands for category management."""

from __future__ import annotations

from typing import Annotated, Optional

import typer

from finncli.utils import console, error, print_json, print_table, success
from finncore.categories import (
    archive_category,
    build_category_tree,
    create_category,
    edit_category,
    list_categories,
    resolve_category,
    search_categories,
)
from finncore.categories_seed import seed_categories
from finncore.database import get_connection

CONTEXT_SETTINGS = {"help_option_names": ["-h", "--help"]}
app = typer.Typer(
    help="Manage categories.",
    no_args_is_help=True,
    context_settings=CONTEXT_SETTINGS,
)


def _get_conn():
    conn = get_connection()
    seed_categories(conn)
    return conn


@app.command("list", context_settings=CONTEXT_SETTINGS)
def category_list(
    all: Annotated[bool, typer.Option("--all", "-a", help="Include archived")] = False,
    flat: Annotated[bool, typer.Option("--flat", help="Flat list instead of tree")] = False,
    full_id: Annotated[bool, typer.Option("--full-id", help="Show full UUIDs")] = False,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """List categories (shows ID, icon, and hierarchy)."""
    conn = _get_conn()
    cats = list_categories(conn, include_archived=all)
    conn.close()

    if json_output:
        print_json([c.model_dump() for c in cats])
        return

    if not cats:
        console.print("[dim]No categories found.[/dim]")
        return

    if flat:
        rows = [
            [
                str(c.id) if full_id else str(c.id)[:8],
                c.icon or "",
                c.name,
                (str(c.parent_id) if full_id else str(c.parent_id)[:8]) if c.parent_id else "",
                "✓" if c.is_system else "",
                "[dim]archived[/dim]" if c.archived else "active",
            ]
            for c in cats
        ]
        print_table(
            "Categories",
            [
                ("ID", "dim"),
                ("", ""),
                ("Name", "bold"),
                ("Parent ID", "dim"),
                ("System", "cyan"),
                ("Status", "dim"),
            ],
            rows,
        )
        return

    # Tree view with visible IDs
    tree = build_category_tree(cats)
    _print_tree(tree, parent_key="", indent=0, full_id=full_id)


def _print_tree(
    tree: dict[str, list],
    parent_key: str,
    indent: int,
    full_id: bool = False,
) -> None:
    children = tree.get(parent_key, [])
    for cat in children:
        prefix = "  " * indent + ("├─ " if indent > 0 else "")
        id_str = str(cat.id) if full_id else str(cat.id)[:8]
        icon = cat.icon or "📁"
        label = f"[dim cyan]({id_str})[/dim cyan] {icon} [bold]{cat.name}[/bold]"
        if cat.archived:
            label += " [dim](archived)[/dim]"
        if cat.is_system:
            label += " [dim](sys)[/dim]"
        console.print(prefix + label)
        _print_tree(tree, str(cat.id), indent + 1, full_id=full_id)


@app.command("search", context_settings=CONTEXT_SETTINGS)
def category_search(
    query: Annotated[str, typer.Argument(help="Keyword or path to search")],
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Search categories by keyword to quickly find their IDs."""
    conn = _get_conn()
    matches = search_categories(conn, query)
    conn.close()

    if json_output:
        print_json(
            [{"id": str(c.id), "name": c.name, "path": p, "icon": c.icon} for c, p in matches]
        )
        return

    if not matches:
        console.print(f"[dim]No categories matching '{query}'.[/dim]")
        return

    rows = [
        [
            str(c.id)[:8],
            str(c.id),
            c.icon or "",
            p,
            "[dim]archived[/dim]" if c.archived else "active",
        ]
        for c, p in matches
    ]
    print_table(
        f"Search Results for '{query}' ({len(matches)} found)",
        [
            ("Short ID", "cyan"),
            ("Full UUID", "dim"),
            ("", ""),
            ("Path", "bold"),
            ("Status", "dim"),
        ],
        rows,
    )


@app.command("add", context_settings=CONTEXT_SETTINGS)
def category_add(
    name: Annotated[Optional[str], typer.Option("--name", "-n", help="Category name")] = None,
    parent: Annotated[
        Optional[str], typer.Option("--parent", "-p", help="Parent category ID or name")
    ] = None,
    icon: Annotated[Optional[str], typer.Option("--icon", help="Emoji icon")] = None,
    color: Annotated[Optional[str], typer.Option("--color", help="Hex color")] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Add a new custom category."""
    if name is None:
        name = typer.prompt("Category name")

    conn = _get_conn()
    parent_id = None
    if parent:
        try:
            parent_cat = resolve_category(conn, parent)
            parent_id = str(parent_cat.id)
        except ValueError as e:
            conn.close()
            error(str(e))
            raise typer.Exit(1)

    cat = create_category(conn, name=name, parent_id=parent_id, icon=icon, color=color)
    conn.close()

    if json_output:
        print_json(cat.model_dump())
    else:
        success(f"Category [bold]{cat.name}[/bold] created (ID: {cat.id})")


@app.command("edit", context_settings=CONTEXT_SETTINGS)
def category_edit(
    category: Annotated[str, typer.Argument(help="Category ID, prefix, or name")],
    name: Annotated[Optional[str], typer.Option("--name", "-n", help="New name")] = None,
    icon: Annotated[Optional[str], typer.Option("--icon", help="New icon")] = None,
    color: Annotated[Optional[str], typer.Option("--color", help="New color")] = None,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Edit a category."""
    conn = _get_conn()
    try:
        resolved = resolve_category(conn, category)
        cat = edit_category(conn, cat_id=str(resolved.id), name=name, icon=icon, color=color)
        conn.close()
    except ValueError as e:
        conn.close()
        error(str(e))
        raise typer.Exit(1)

    if json_output:
        print_json(cat.model_dump())
    else:
        success(f"Category [bold]{cat.name}[/bold] updated.")


@app.command("archive", context_settings=CONTEXT_SETTINGS)
def category_archive(
    category: Annotated[str, typer.Argument(help="Category ID, prefix, or name")],
    unarchive: Annotated[bool, typer.Option("--unarchive", help="Unarchive instead")] = False,
    dry_run: Annotated[bool, typer.Option("--dry-run", help="Preview without executing")] = False,
    json_output: Annotated[bool, typer.Option("--json", help="Output as JSON")] = False,
) -> None:
    """Archive (or unarchive) a category."""
    action = "unarchive" if unarchive else "archive"
    conn = _get_conn()
    try:
        resolved = resolve_category(conn, category)
        if dry_run:
            console.print(
                f"[dim][dry-run] Would {action} category {resolved.name} ({resolved.id})[/dim]"
            )
            conn.close()
            return

        cat = archive_category(conn, cat_id=str(resolved.id), archived=not unarchive)
        conn.close()
    except ValueError as e:
        conn.close()
        error(str(e))
        raise typer.Exit(1)

    if json_output:
        print_json(cat.model_dump())
    else:
        success(f"Category [bold]{cat.name}[/bold] {'unarchived' if unarchive else 'archived'}.")
