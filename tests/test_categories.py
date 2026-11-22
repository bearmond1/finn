"""Tests for category operations."""

from __future__ import annotations

from finncore.categories import (
    create_category,
    list_categories,
    resolve_category,
    search_categories,
)


def test_system_categories_seeded(db):
    cats = list_categories(db, include_archived=False)
    # 16 top-level categories + children
    assert len(cats) >= 40
    names = [c.name for c in cats]
    assert "Food & Dining" in names
    assert "Groceries" in names
    assert "Other" in names


def test_resolve_category(db):
    cat = resolve_category(db, "Groceries")
    assert cat.name == "Groceries"

    by_id_prefix = resolve_category(db, str(cat.id)[:8])
    assert by_id_prefix.id == cat.id


def test_create_and_search_custom_category(db):
    parent = resolve_category(db, "Food & Dining")
    new_cat = create_category(
        db, name="Artisan Bakery", parent_id=str(parent.id), icon="🥖"
    )
    assert new_cat.name == "Artisan Bakery"
    assert new_cat.parent_id == parent.id

    matches = search_categories(db, "Bakery")
    assert len(matches) == 1
    assert matches[0][0].name == "Artisan Bakery"
