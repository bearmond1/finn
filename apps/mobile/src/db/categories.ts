import type { SQLiteBindValue } from 'expo-sqlite';
import { getDatabase, generateUUID } from './sqlite';
import { Category, CategoryKind, TransactionType } from './types';
import {
  KNOWN_INCOME_CATEGORY_NAMES,
  isProtectedCategory,
  isIncomeCategory,
  buildCategoryPathMap,
  buildCategoryTree,
  type CategoryTreeNode,
} from './category-tree';

export {
  isProtectedCategory,
  isIncomeCategory,
  buildCategoryPathMap,
  buildCategoryTree,
  type CategoryTreeNode,
};

interface CategoryDbRow {
  id: string;
  name: string;
  parent_id: string | null;
  icon: string | null;
  color: string | null;
  kind: string | null;
  is_system: number;
  archived: number;
  created_at: string;
  updated_at: string;
  usage_count?: number | null;
}

function mapCategoryRow(r: CategoryDbRow): Category {
  return {
    id: r.id,
    name: r.name,
    parent_id: r.parent_id,
    icon: r.icon,
    color: r.color,
    kind: r.kind === 'income' ? 'income' : r.kind === 'expense' ? 'expense' : null,
    is_system: Boolean(r.is_system),
    archived: Boolean(r.archived),
    created_at: r.created_at,
    updated_at: r.updated_at,
    usage_count: Number(r.usage_count ?? 0),
  };
}

/**
 * Lightweight category lookup without transaction usage counts (for internal ancestry/path checks).
 */
export function listCategoriesRaw(includeArchived = false): Category[] {
  const db = getDatabase();
  const sql = `
    SELECT id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at
    FROM categories
    ${includeArchived ? '' : 'WHERE archived = 0'}
    ORDER BY name ASC;
  `;
  return db.getAllSync<CategoryDbRow>(sql).map(mapCategoryRow);
}

export function listCategories(includeArchived = false): Category[] {
  const db = getDatabase();
  const sql = `
    SELECT
      c.*,
      COUNT(t.id) as usage_count
    FROM categories c
    LEFT JOIN transactions t
      ON t.category_id = c.id AND t.is_deleted = 0
    ${includeArchived ? '' : 'WHERE c.archived = 0'}
    GROUP BY c.id
    ORDER BY c.name ASC;
  `;
  return db.getAllSync<CategoryDbRow>(sql).map(mapCategoryRow);
}

export function getCategory(id: string): Category | null {
  const db = getDatabase();
  const row = db.getFirstSync<CategoryDbRow>(
    `SELECT
       c.*,
       COUNT(t.id) as usage_count
     FROM categories c
     LEFT JOIN transactions t
       ON t.category_id = c.id AND t.is_deleted = 0
     WHERE c.id = ?
     GROUP BY c.id;`,
    [id]
  );
  if (!row) return null;
  return mapCategoryRow(row);
}

export function filterCategoriesByType(categories: Category[], type: TransactionType): Category[] {
  if (type === 'transfer') return categories;
  // Build ancestry map including archived parents if any parent isn't in `categories`
  const byId = new Map(categories.map((c) => [c.id, c]));
  const hasMissingParent = categories.some((c) => c.parent_id && !byId.has(c.parent_id));
  if (hasMissingParent) {
    for (const fullCat of listCategoriesRaw(true)) {
      if (!byId.has(fullCat.id)) {
        byId.set(fullCat.id, fullCat);
      }
    }
  }

  if (type === 'income') {
    return categories.filter((c) => isIncomeCategory(c, byId));
  }
  return categories.filter((c) => !isIncomeCategory(c, byId));
}

export function getDefaultCategory(type: TransactionType): Category | null {
  const db = getDatabase();
  const targetName = type === 'income' ? 'Other Income' : 'Other';
  const row = db.getFirstSync<CategoryDbRow>(
    'SELECT * FROM categories WHERE name = ? AND archived = 0 LIMIT 1;',
    [targetName]
  );
  if (row) {
    return mapCategoryRow(row);
  }

  // Type-safe fallback so an income default NEVER returns an expense category
  const active = listCategoriesRaw(false);
  const typed = filterCategoriesByType(active, type);
  if (typed.length > 0) {
    const leaf = typed.find((c) => c.parent_id !== null) || typed[0];
    return leaf;
  }
  return active[0] || null;
}

export function listTopUsedCategories(type: TransactionType, limit = 8): Category[] {
  const db = getDatabase();
  const rows = db.getAllSync<CategoryDbRow>(
    `SELECT
       c.*,
       COUNT(t.id) as usage_count
     FROM categories c
     LEFT JOIN transactions t
       ON t.category_id = c.id AND t.is_deleted = 0 AND t.type = ?
     WHERE c.archived = 0
     GROUP BY c.id
     ORDER BY usage_count DESC, (c.parent_id IS NULL) ASC, c.name ASC;`,
    [type]
  );

  const all: Category[] = rows.map(mapCategoryRow);
  const filtered = filterCategoriesByType(all, type);
  return filtered.slice(0, limit);
}

function resolveCategoryKind(
  explicitKind: CategoryKind | null | undefined,
  parentId: string | null | undefined,
  name: string,
  allById?: Map<string, Category>
): CategoryKind {
  if (explicitKind === 'income' || explicitKind === 'expense') {
    return explicitKind;
  }
  if (parentId) {
    const byId = allById ?? new Map(listCategoriesRaw(true).map((c) => [c.id, c]));
    const parent = byId.get(parentId);
    if (parent && isIncomeCategory(parent, byId)) {
      return 'income';
    }
  }
  const lower = name.trim().toLowerCase();
  if (KNOWN_INCOME_CATEGORY_NAMES.has(lower) || lower.includes('income')) {
    return 'income';
  }
  return 'expense';
}

export function createCategory(data: {
  name: string;
  parent_id?: string | null;
  icon?: string | null;
  color?: string | null;
  kind?: CategoryKind | null;
}): Category {
  const db = getDatabase();
  const trimmed = data.name.trim();
  if (!trimmed) {
    throw new Error('Category name is required.');
  }

  const kind = resolveCategoryKind(data.kind, data.parent_id, trimmed);
  const id = generateUUID();
  const now = new Date().toISOString();
  db.runSync(
    `INSERT INTO categories (id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?);`,
    [id, trimmed, data.parent_id || null, data.icon || '🏷️', data.color || '#6C757D', kind, now, now]
  );

  return getCategory(id)!;
}

export function updateCategory(
  id: string,
  data: {
    name?: string;
    parent_id?: string | null;
    icon?: string | null;
    color?: string | null;
    kind?: CategoryKind | null;
    archived?: boolean;
  }
): Category {
  const db = getDatabase();
  const existing = getCategory(id);
  if (!existing) {
    throw new Error('Category not found.');
  }

  const updates: string[] = [];
  const params: SQLiteBindValue[] = [];
  let cachedById: Map<string, Category> | undefined;
  const getById = () => {
    if (!cachedById) {
      cachedById = new Map(listCategoriesRaw(true).map((c) => [c.id, c]));
    }
    return cachedById;
  };

  if (data.name !== undefined) {
    const trimmed = data.name.trim();
    if (!trimmed) throw new Error('Category name cannot be empty.');
    updates.push('name = ?');
    params.push(trimmed);
  }

  if (data.parent_id !== undefined) {
    if (data.parent_id === id) {
      throw new Error('A category cannot be its own parent.');
    }
    if (data.parent_id) {
      const byId = getById();
      let curr = byId.get(data.parent_id);
      const visited = new Set<string>();
      while (curr) {
        if (curr.id === id) {
          throw new Error('Cannot move a category under its own subcategory.');
        }
        if (!curr.parent_id || visited.has(curr.id)) break;
        visited.add(curr.id);
        curr = byId.get(curr.parent_id);
      }
    }
    updates.push('parent_id = ?');
    params.push(data.parent_id || null);
  }

  if (data.kind !== undefined) {
    const resolved = resolveCategoryKind(
      data.kind,
      data.parent_id !== undefined ? data.parent_id : existing.parent_id,
      data.name !== undefined ? data.name : existing.name,
      cachedById
    );
    updates.push('kind = ?');
    params.push(resolved);
  } else if (data.parent_id !== undefined && data.parent_id) {
    const byId = getById();
    const nextParent = byId.get(data.parent_id);
    if (nextParent) {
      updates.push('kind = ?');
      params.push(isIncomeCategory(nextParent, byId) ? 'income' : 'expense');
    }
  }

  if (data.icon !== undefined) {
    updates.push('icon = ?');
    params.push(data.icon || null);
  }

  if (data.color !== undefined) {
    updates.push('color = ?');
    params.push(data.color || null);
  }

  if (data.archived !== undefined) {
    updates.push('archived = ?');
    params.push(data.archived ? 1 : 0);
  }

  if (updates.length > 0) {
    const now = new Date().toISOString();
    updates.push('updated_at = ?');
    params.push(now, id);
    db.runSync(`UPDATE categories SET ${updates.join(', ')} WHERE id = ?;`, params);
  }

  return getCategory(id)!;
}

export function deleteCategory(id: string): { reassignedCount: number } {
  const db = getDatabase();
  const existing = getCategory(id);
  if (!existing) {
    throw new Error('Category not found.');
  }
  if (isProtectedCategory(existing)) {
    throw new Error(`"${existing.name}" is a required default category and cannot be deleted.`);
  }

  const all = listCategoriesRaw(true);
  const byId = new Map(all.map((c) => [c.id, c]));
  const incomeCat = isIncomeCategory(existing, byId);
  const fallback = getDefaultCategory(incomeCat ? 'income' : 'expense');
  const fallbackId = fallback && fallback.id !== id ? fallback.id : null;
  const now = new Date().toISOString();

  let reassignedCount = 0;

  db.withTransactionSync(() => {
    const countRow = db.getFirstSync<{ count: number }>(
      'SELECT COUNT(*) as count FROM transactions WHERE category_id = ?;',
      [id]
    );
    reassignedCount = countRow?.count ?? 0;

    db.runSync(
      'UPDATE transactions SET category_id = ?, updated_at = ? WHERE category_id = ?;',
      [fallbackId, now, id]
    );

    db.runSync(
      'UPDATE recurring_transactions SET category_id = ?, updated_at = ? WHERE category_id = ?;',
      [fallbackId, now, id]
    );

    db.runSync(
      'UPDATE sms_suggestions SET category_id = ?, updated_at = ? WHERE category_id = ?;',
      [fallbackId, now, id]
    );

    db.runSync(
      'UPDATE categories SET parent_id = ?, updated_at = ? WHERE parent_id = ?;',
      [existing.parent_id || null, now, id]
    );

    db.runSync('DELETE FROM categories WHERE id = ?;', [id]);
  });

  return { reassignedCount };
}
