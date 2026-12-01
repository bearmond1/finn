import { getDatabase, generateUUID } from './sqlite';
import { Category, TransactionType } from './types';

export interface CategoryTreeNode {
  category: Category;
  children: CategoryTreeNode[];
  depth: number;
  path: string;
}

const PROTECTED_CATEGORY_NAMES = new Set(['Other', 'Other Income']);

export function isProtectedCategory(cat: Category): boolean {
  return PROTECTED_CATEGORY_NAMES.has(cat.name);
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
  return rows.map((r) => ({
    ...r,
    is_system: Boolean(r.is_system),
    archived: Boolean(r.archived),
    usage_count: Number(r.usage_count ?? 0),
  }));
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
  return {
    ...row,
    is_system: Boolean(row.is_system),
    archived: Boolean(row.archived),
    usage_count: Number(row.usage_count ?? 0),
  };
}

export function getDefaultCategory(type: TransactionType): Category | null {
  const db = getDatabase();
  const targetName = type === 'income' ? 'Other Income' : 'Other';
  const row = db.getFirstSync<any>(
    'SELECT * FROM categories WHERE name = ? AND archived = 0 LIMIT 1;',
    [targetName]
  );
  if (!row) {
    const fallback = db.getFirstSync<any>('SELECT * FROM categories WHERE archived = 0 LIMIT 1;');
    if (!fallback) return null;
    return {
      ...fallback,
      is_system: Boolean(fallback.is_system),
      archived: Boolean(fallback.archived),
    };
  }
  return {
    ...row,
    is_system: Boolean(row.is_system),
    archived: Boolean(row.archived),
  };
}

export function isIncomeCategory(cat: Category, byId: Map<string, Category>): boolean {
  let curr: Category | undefined = cat;
  const visited = new Set<string>();
  while (curr) {
    if (curr.name.toLowerCase() === 'income' || curr.name.toLowerCase().includes('income')) {
      return true;
    }
    if (!curr.parent_id || visited.has(curr.id)) break;
    visited.add(curr.id);
    curr = byId.get(curr.parent_id);
  }
  return false;
}

export function filterCategoriesByType(categories: Category[], type: TransactionType): Category[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  if (type === 'income') {
    return categories.filter((c) => isIncomeCategory(c, byId));
  }
  if (type === 'expense') {
    return categories.filter((c) => !isIncomeCategory(c, byId));
  }
  return categories;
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

  const all: Category[] = rows.map((r) => ({
    ...r,
    is_system: Boolean(r.is_system),
    archived: Boolean(r.archived),
    usage_count: Number(r.usage_count ?? 0),
  }));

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

export function createCategory(data: {
  name: string;
  parent_id?: string | null;
  icon?: string | null;
  color?: string | null;
}): Category {
  const db = getDatabase();
  const trimmed = data.name.trim();
  if (!trimmed) {
    throw new Error('Category name is required.');
  }

  const id = generateUUID();
  const now = new Date().toISOString();
  db.runSync(
    `INSERT INTO categories (id, name, parent_id, icon, color, is_system, archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?);`,
    [id, trimmed, data.parent_id || null, data.icon || '🏷️', data.color || '#6C757D', now, now]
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
      // Prevent cycle: ensure requested parent is not a descendant of this category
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

  // Reassign referencing transactions to fallback category to satisfy FK integrity
  db.runSync(
    'UPDATE transactions SET category_id = ?, updated_at = ? WHERE category_id = ?;',
    [fallbackId, now, id]
  );

  // Reparent direct children to deleted category's parent (or root)
  db.runSync(
    'UPDATE categories SET parent_id = ?, updated_at = ? WHERE parent_id = ?;',
    [existing.parent_id || null, now, id]
  );

  // Delete category record
  db.runSync('DELETE FROM categories WHERE id = ?;', [id]);

  return { reassignedCount };
}
