import type { TransactionType } from './types';

export interface PayeeHistoryRow {
  payee: string;
  type: TransactionType;
  category_id: string | null;
  category_name: string | null;
  category_icon: string | null;
  timestamp_unix: number;
}

export interface PayeeSuggestion {
  payee: string;
  categoryId: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  count: number;
  latestTimestampUnix: number;
}

interface PayeeGroup {
  displayPayee: string;
  latestTimestampUnix: number;
  count: number;
  categories: Map<
    string,
    {
      id: string;
      name: string | null;
      icon: string | null;
      count: number;
      latestTs: number;
    }
  >;
}

/**
 * Ranks historical payees for instant autocomplete chips on the Add screen.
 * - Filters strictly by transaction `type` (`expense` vs `income`).
 * - Ranks prefix matches > word-boundary matches > substring matches, tie-broken by frequency + recency.
 * - Excludes an already-typed exact match so the chip row only offers actionable completions.
 */
export function rankPayeeSuggestions(
  rows: PayeeHistoryRow[],
  query: string,
  type: TransactionType,
  maxResults = 5
): PayeeSuggestion[] {
  if (type === 'transfer' || maxResults <= 0) return [];

  const groups = new Map<string, PayeeGroup>();

  for (const row of rows) {
    if (row.type !== type) continue;
    const trimmed = row.payee?.trim();
    if (!trimmed) continue;

    const key = trimmed.toLowerCase();
    const ts = Number(row.timestamp_unix) || 0;
    let group = groups.get(key);

    if (!group) {
      group = {
        displayPayee: trimmed,
        latestTimestampUnix: ts,
        count: 0,
        categories: new Map(),
      };
      groups.set(key, group);
    }

    group.count += 1;
    if (ts >= group.latestTimestampUnix) {
      group.latestTimestampUnix = ts;
      group.displayPayee = trimmed;
    }

    if (row.category_id) {
      const catEntry = group.categories.get(row.category_id);
      if (catEntry) {
        catEntry.count += 1;
        if (ts >= catEntry.latestTs) {
          catEntry.latestTs = ts;
          catEntry.name = row.category_name;
          catEntry.icon = row.category_icon;
        }
      } else {
        group.categories.set(row.category_id, {
          id: row.category_id,
          name: row.category_name,
          icon: row.category_icon,
          count: 1,
          latestTs: ts,
        });
      }
    }
  }

  const q = query.trim().toLowerCase();
  const candidates: Array<PayeeSuggestion & { matchTier: number }> = [];

  for (const [key, group] of groups.entries()) {
    if (q.length > 0 && key === q) {
      continue;
    }

    let matchTier = 0;
    if (q.length > 0) {
      if (key.startsWith(q)) {
        matchTier = 3;
      } else if (key.includes(` ${q}`) || key.includes(`-${q}`)) {
        matchTier = 2;
      } else if (key.includes(q)) {
        matchTier = 1;
      } else {
        continue;
      }
    }

    let bestCat: { id: string; name: string | null; icon: string | null; count: number; latestTs: number } | null =
      null;
    for (const cat of group.categories.values()) {
      if (
        !bestCat ||
        cat.count > bestCat.count ||
        (cat.count === bestCat.count && cat.latestTs > bestCat.latestTs)
      ) {
        bestCat = cat;
      }
    }

    candidates.push({
      payee: group.displayPayee,
      categoryId: bestCat?.id ?? null,
      categoryName: bestCat?.name ?? null,
      categoryIcon: bestCat?.icon ?? null,
      count: group.count,
      latestTimestampUnix: group.latestTimestampUnix,
      matchTier,
    });
  }

  candidates.sort((a, b) => {
    if (b.matchTier !== a.matchTier) return b.matchTier - a.matchTier;
    if (b.count !== a.count) return b.count - a.count;
    return b.latestTimestampUnix - a.latestTimestampUnix;
  });

  return candidates.slice(0, maxResults).map(({ matchTier: _tier, ...rest }) => rest);
}
