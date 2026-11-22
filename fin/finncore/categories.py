"""Category CRUD operations and lookup helpers."""

from __future__ import annotations

import uuid
from typing import Optional

import duckdb

from finncore.models import Category


def list_categories(
    conn: duckdb.DuckDBPyConnection,
    include_archived: bool = False,
) -> list[Category]:
    """Return all categories, optionally including archived ones."""
    where = "" if include_archived else "WHERE archived = FALSE"
    rows = conn.execute(
        f"SELECT id, name, parent_id, icon, color, is_system, archived "
        f"FROM categories {where} ORDER BY name"
    ).fetchall()
    return [_row_to_category(r) for r in rows]


def create_category(
    conn: duckdb.DuckDBPyConnection,
    name: str,
    parent_id: Optional[str] = None,
    icon: Optional[str] = None,
    color: Optional[str] = None,
) -> Category:
    """Create a new user-defined category."""
    cat_id = str(uuid.uuid4())
    conn.execute(
        "INSERT INTO categories (id, name, parent_id, icon, color, is_system, archived) "
        "VALUES (?, ?, ?, ?, ?, FALSE, FALSE)",
        [cat_id, name, parent_id, icon, color],
    )
    return get_category(conn, cat_id)


def get_category(conn: duckdb.DuckDBPyConnection, cat_id: str) -> Category:
    """Fetch a single category by ID."""
    row = conn.execute(
        "SELECT id, name, parent_id, icon, color, is_system, archived FROM categories WHERE id = ?",
        [cat_id],
    ).fetchone()
    if row is None:
        raise ValueError(f"Category '{cat_id}' not found")
    return _row_to_category(row)


def edit_category(
    conn: duckdb.DuckDBPyConnection,
    cat_id: str,
    name: Optional[str] = None,
    icon: Optional[str] = None,
    color: Optional[str] = None,
) -> Category:
    """Update mutable fields of a category."""
    updates: list[str] = []
    params: list = []
    if name is not None:
        updates.append("name = ?")
        params.append(name)
    if icon is not None:
        updates.append("icon = ?")
        params.append(icon)
    if color is not None:
        updates.append("color = ?")
        params.append(color)

    if not updates:
        return get_category(conn, cat_id)

    params.append(cat_id)
    conn.execute(f"UPDATE categories SET {', '.join(updates)} WHERE id = ?", params)
    return get_category(conn, cat_id)


def archive_category(
    conn: duckdb.DuckDBPyConnection,
    cat_id: str,
    archived: bool = True,
) -> Category:
    """Archive (or unarchive) a category."""
    conn.execute(
        "UPDATE categories SET archived = ? WHERE id = ?",
        [archived, cat_id],
    )
    return get_category(conn, cat_id)


def build_category_tree(categories: list[Category]) -> dict[str, list[Category]]:
    """Return a dict mapping parent_id (or None key as '') to list of children."""
    tree: dict[str, list[Category]] = {}
    for cat in categories:
        key = str(cat.parent_id) if cat.parent_id else ""
        tree.setdefault(key, []).append(cat)
    return tree


def get_category_path_map(conn: duckdb.DuckDBPyConnection) -> dict[str, str]:
    """Return a mapping of category_id -> full hierarchical path string."""
    cats = list_categories(conn, include_archived=True)
    by_id = {str(c.id): c for c in cats}

    path_map: dict[str, str] = {}
    for c in cats:
        parts = [c.name]
        curr = c
        visited = {str(curr.id)}
        while curr.parent_id:
            parent = by_id.get(str(curr.parent_id))
            if not parent or str(parent.id) in visited:
                break
            parts.append(parent.name)
            visited.add(str(parent.id))
            curr = parent
        parts.reverse()
        path_map[str(c.id)] = " > ".join(parts)
    return path_map


def search_categories(conn: duckdb.DuckDBPyConnection, query: str) -> list[tuple[Category, str]]:
    """Search categories by keyword across name or path."""
    cats = list_categories(conn, include_archived=True)
    path_map = get_category_path_map(conn)
    q = query.strip().lower()

    matches = []
    for c in cats:
        path = path_map.get(str(c.id), c.name)
        if q in c.name.lower() or q in path.lower() or q in str(c.id).lower():
            matches.append((c, path))
    return matches


def resolve_category(conn: duckdb.DuckDBPyConnection, query: str) -> Category:
    """
    Resolve a category by ID, prefix, exact name, or path.
    Raises ValueError with suggestions if ambiguous or not found.
    """
    raw = query.strip()
    if not raw:
        raise ValueError("Category identifier cannot be empty")

    # 1. Exact UUID or prefix
    exact_id = conn.execute(
        "SELECT id, name, parent_id, icon, color, is_system, archived FROM categories WHERE id = ?",
        [raw],
    ).fetchone()
    if exact_id:
        return _row_to_category(exact_id)

    prefix_rows = conn.execute(
        "SELECT id, name, parent_id, icon, color, is_system, archived FROM categories WHERE id LIKE ? AND archived = FALSE",
        [f"{raw}%"],
    ).fetchall()
    if len(prefix_rows) == 1:
        return _row_to_category(prefix_rows[0])
    elif len(prefix_rows) > 1:
        candidates = ", ".join(f"{r[1]} ({r[0][:8]})" for r in prefix_rows[:5])
        raise ValueError(f"Ambiguous category ID prefix '{raw}'. Candidates: {candidates}")

    # 2. Exact name match (case-insensitive)
    name_rows = conn.execute(
        "SELECT id, name, parent_id, icon, color, is_system, archived FROM categories WHERE LOWER(name) = LOWER(?) AND archived = FALSE",
        [raw],
    ).fetchall()
    if len(name_rows) == 1:
        return _row_to_category(name_rows[0])

    # 3. Path match or substring match
    matches = search_categories(conn, raw)
    # Filter active only
    active_matches = [(c, p) for c, p in matches if not c.archived]
    if len(active_matches) == 1:
        return active_matches[0][0]
    elif len(active_matches) > 1:
        # Check if one of them matches exact name
        exact_sub = [c for c, p in active_matches if c.name.lower() == raw.lower()]
        if len(exact_sub) == 1:
            return exact_sub[0]
        cands = ", ".join(f"{p} ({str(c.id)[:8]})" for c, p in active_matches[:5])
        raise ValueError(
            f"Multiple categories matched '{raw}': {cands}. Please be more specific or use ID."
        )

    raise ValueError(
        f"Category '{raw}' not found. Run 'fin category list' or 'fin category search' to view categories."
    )


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------


def _row_to_category(row: tuple) -> Category:
    return Category(
        id=row[0],
        name=row[1],
        parent_id=row[2],
        icon=row[3],
        color=row[4],
        is_system=bool(row[5]),
        archived=bool(row[6]),
    )
