import { getDatabase, generateUUID } from './sqlite';
import { Category, CategoryKind, TransactionType } from './types';

export interface CategoryTreeNode {
  category: Category;
  children: CategoryTreeNode[];
  depth: number;
  path: string;
}

const PROTECTED_CATEGORY_NAMES = new Set(['Other', 'Other Income', 'Income']);

const KNOWN_INCOME_NAMES = new Set([
  'income',
  'salary & wages',
  'freelance & contract',
  'investments & dividends',
  'interest & yield',
  'gifts & grants',
  'refunds & reimbursements',
  'other income',
]);

export function isProtectedCategory(cat: Category): boolean {
  return PROTECTED_CATEGORY_NAMES.has(cat.name);
}

function mapCategoryRow(r: any): Category {
  return {
    ...r,
    kind: r.kind === 'income' ? 'income' : r.kind === 'expense' ? 'expense' : null,
    is_system: Boolean(r.is_system),
    archived: Boolean(r.archived),
    usage_count: Number(r.usage_count ?? 0),
  };
}

export function listCategories(includeArchived = false): Category[] {
  const db = getDatabase();
  const sql = `
    SELECT
      c.*,
      (
        SELECT COUNT(*)
        FROM transactions t
        WHERE t.category_id = c.id AND t.is_deleted = 0
      ) as usage_count
    FROM categories c
    ${includeArchived ? '' : 'WHERE c.archived = 0'}
    ORDER BY c.name ASC;
  `;
  const rows = db.getAllSync<any>(sql);
  return rows.map(mapCategoryRow);
}

export function getCategory(id: string): Category | null {
  const db = getDatabase();
  const row = db.getFirstSync<any>(
    `SELECT
       c.*,
       (SELECT COUNT(*) FROM transactions t WHERE t.category_id = c.id AND t.is_deleted = 0) as usage_count
     FROM categories c
     WHERE c.id = ?;`,
    [id]
  );
  if (!row) return null;
  return mapCategoryRow(row);
}

export function isIncomeCategory(cat: Category, byId: Map<string, Category>): boolean {
  if (cat.kind === 'income') return true;
  if (cat.kind === 'expense') {
    // Still double-check ancestry in case synced records didn't populate kind
    const lowerSelf = cat.name.trim().toLowerCase();
    if (KNOWN_INCOME_NAMES.has(lowerSelf) || lowerSelf.includes('income')) {
      return true;
    }
  }
  let curr: Category | undefined = cat;
  const visited = new Set<string>();
  while (curr) {
    if (curr.kind === 'income') return true;
    const lower = curr.name.trim().toLowerCase();
    if (KNOWN_INCOME_NAMES.has(lower) || lower.includes('income')) {
      return true;
    }
    if (!curr.parent_id || visited.has(curr.id)) break;
    visited.add(curr.id);
    curr = byId.get(curr.parent_id);
  }
  return false;
}

export function filterCategoriesByType(categories: Category[], type: TransactionType): Category[] {
  if (type === 'transfer') return categories;
  // Build ancestry map including archived parents if any parent isn't in `categories`
  const byId = new Map(categories.map((c) => [c.id, c]));
  const hasMissingParent = categories.some((c) => c.parent_id && !byId.has(c.parent_id));
  if (hasMissingParent) {
    for (const fullCat of listCategories(true)) {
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
  const row = db.getFirstSync<any>(
    'SELECT * FROM categories WHERE name = ? AND archived = 0 LIMIT 1;',
    [targetName]
  );
  if (row) {
    return mapCategoryRow(row);
  }

  // Type-safe fallback so an income default NEVER returns an expense category
  const active = listCategories(false);
  const typed = filterCategoriesByType(active, type);
  if (typed.length > 0) {
    const leaf = typed.find((c) => c.parent_id !== null) || typed[0];
    return leaf;
  }
  return active[0] || null;
}

export function listTopUsedCategories(type: TransactionType, limit = 8): Category[] {
  const db = getDatabase();
  const rows = db.getAllSync<any>(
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

export function buildCategoryPathMap(categories: Category[]): Map<string, string> {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const pathMap = new Map<string, string>();

  for (const cat of categories) {
    const parts = [cat.name];
    let curr: Category | undefined = cat;
    const visited = new Set<string>([cat.id]);
    while (curr?.parent_id) {
      const parent = byId.get(curr.parent_id);
      if (!parent || visited.has(parent.id)) break;
      parts.push(parent.name);
      visited.add(parent.id);
      curr = parent;
    }
    parts.reverse();
    pathMap.set(cat.id, parts.join(' > '));
  }

  return pathMap;
}

export function buildCategoryTree(categories: Category[]): CategoryTreeNode[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const pathMap = buildCategoryPathMap(categories);
  const childrenMap = new Map<string, Category[]>();

  for (const cat of categories) {
    const parentKey = cat.parent_id && byId.has(cat.parent_id) ? cat.parent_id : '__root__';
    const list = childrenMap.get(parentKey) || [];
    list.push(cat);
    childrenMap.set(parentKey, list);
  }

  const sortByName = (list: Category[]) =>
    [...list].sort((a, b) => a.name.localeCompare(b.name));

  const buildNodes = (parentKey: string, depth: number, visited: Set<string>): CategoryTreeNode[] => {
    const children = sortByName(childrenMap.get(parentKey) || []);
    return children
      .filter((c) => !visited.has(c.id))
      .map((cat) => {
        const nextVisited = new Set(visited);
        nextVisited.add(cat.id);
        return {
          category: cat,
          children: buildNodes(cat.id, depth + 1, nextVisited),
          depth,
          path: pathMap.get(cat.id) || cat.name,
        };
      });
  };

  return buildNodes('__root__', 0, new Set());
}

function resolveCategoryKind(
  explicitKind: CategoryKind | null | undefined,
  parentId: string | null | undefined,
  name: string
): CategoryKind {
  if (explicitKind === 'income' || explicitKind === 'expense') {
    return explicitKind;
  }
  if (parentId) {
    const all = listCategories(true);
    const byId = new Map(all.map((c) => [c.id, c]));
    const parent = byId.get(parentId);
    if (parent && isIncomeCategory(parent, byId)) {
      return 'income';
    }
  }
  const lower = name.trim().toLowerCase();
  if (KNOWN_INCOME_NAMES.has(lower) || lower.includes('income')) {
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
  const params: any[] = [];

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
      const all = listCategories(true);
      const byId = new Map(all.map((c) => [c.id, c]));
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
      data.name !== undefined ? data.name : existing.name
    );
    updates.push('kind = ?');
    params.push(resolved);
  } else if (data.parent_id !== undefined && data.parent_id) {
    const all = listCategories(true);
    const byId = new Map(all.map((c) => [c.id, c]));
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

  const all = listCategories(true);
  const byId = new Map(all.map((c) => [c.id, c]));
  const incomeCat = isIncomeCategory(existing, byId);
  const fallback = getDefaultCategory(incomeCat ? 'income' : 'expense');
  const fallbackId = fallback && fallback.id !== id ? fallback.id : null;
  const now = new Date().toISOString();

  const countRow = db.getFirstSync<{ count: number }>(
    'SELECT COUNT(*) as count FROM transactions WHERE category_id = ?;',
    [id]
  );
  const reassignedCount = countRow?.count ?? 0;

  db.runSync(
    'UPDATE transactions SET category_id = ?, updated_at = ? WHERE category_id = ?;',
    [fallbackId, now, id]
  );

  // Also reassign any recurring rules referencing this deleted category
  db.runSync(
    'UPDATE recurring_transactions SET category_id = ?, updated_at = ? WHERE category_id = ?;',
    [fallbackId, now, id]
  );

  db.runSync(
    'UPDATE categories SET parent_id = ?, updated_at = ? WHERE parent_id = ?;',
    [existing.parent_id || null, now, id]
  );

  db.runSync('DELETE FROM categories WHERE id = ?;', [id]);

  return { reassignedCount };
}
