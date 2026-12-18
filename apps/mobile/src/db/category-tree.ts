import type { Category } from './types';

export interface CategoryTreeNode {
  category: Category;
  children: CategoryTreeNode[];
  depth: number;
  path: string;
}

export const PROTECTED_CATEGORY_NAMES = new Set(['Other', 'Other Income', 'Income']);

export const KNOWN_INCOME_CATEGORY_NAMES = new Set([
  'income',
  'salary & wages',
  'freelance & contract',
  'investments & dividends',
  'interest & yield',
  'gifts & grants',
  'refunds & reimbursements',
  'other income',
]);

export function isProtectedCategory(cat: Pick<Category, 'name'>): boolean {
  return PROTECTED_CATEGORY_NAMES.has(cat.name);
}

export function isIncomeCategory(
  cat: Pick<Category, 'id' | 'name' | 'parent_id' | 'kind'>,
  byId: Map<string, Pick<Category, 'id' | 'name' | 'parent_id' | 'kind'>>
): boolean {
  if (cat.kind === 'income') return true;
  if (cat.kind === 'expense') {
    // Still double-check ancestry in case synced records didn't populate kind
    const lowerSelf = cat.name.trim().toLowerCase();
    if (KNOWN_INCOME_CATEGORY_NAMES.has(lowerSelf) || lowerSelf.includes('income')) {
      return true;
    }
  }
  let curr: Pick<Category, 'id' | 'name' | 'parent_id' | 'kind'> | undefined = cat;
  const visited = new Set<string>();
  while (curr) {
    if (curr.kind === 'income') return true;
    const lower = curr.name.trim().toLowerCase();
    if (KNOWN_INCOME_CATEGORY_NAMES.has(lower) || lower.includes('income')) {
      return true;
    }
    if (!curr.parent_id || visited.has(curr.id)) break;
    visited.add(curr.id);
    curr = byId.get(curr.parent_id);
  }
  return false;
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

  const buildNodes = (
    parentKey: string,
    depth: number,
    visited: Set<string>
  ): CategoryTreeNode[] => {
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
