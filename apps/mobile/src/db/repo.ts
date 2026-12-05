import { getDatabase, generateUUID } from './sqlite';
import { Account, Transaction, TransactionType, AccountType } from './types';
import {
  listCategories,
  getDefaultCategory,
  buildCategoryPathMap,
} from './categories';

export {
  listCategories,
  getCategory,
  getDefaultCategory,
  listTopUsedCategories,
  filterCategoriesByType,
  buildCategoryPathMap,
  buildCategoryTree,
  createCategory,
  updateCategory,
  deleteCategory,
  isProtectedCategory,
  isIncomeCategory,
} from './categories';
export type { CategoryTreeNode } from './categories';

export function getSystemTimezoneString(): string {
  const offsetMinutes = -new Date().getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const hours = Math.floor(Math.abs(offsetMinutes) / 60);
  const minutes = Math.abs(offsetMinutes) % 60;
  return `${sign}${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

export function getCurrentDateString(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getCurrentTimeString(): string {
  const d = new Date();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const seconds = String(d.getSeconds()).padStart(2, '0');
  return `${hours}:${minutes}:${seconds}`;
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

export function listAccounts(includeArchived = false): Account[] {
  const db = getDatabase();
  const sql = `
    SELECT * FROM accounts
    ${includeArchived ? '' : 'WHERE archived = 0'}
    ORDER BY created_at ASC;
  `;
  const rows = db.getAllSync<any>(sql);

  return rows.map((r) => {
    const balance = calculateAccountBalance(r.id, r.initial_balance);
    return {
      ...r,
      archived: Boolean(r.archived),
      balance,
    };
  });
}

export function getAccount(id: string): Account | null {
  const db = getDatabase();
  const row = db.getFirstSync<any>('SELECT * FROM accounts WHERE id = ?;', [id]);
  if (!row) return null;
  return {
    ...row,
    archived: Boolean(row.archived),
    balance: calculateAccountBalance(row.id, row.initial_balance),
  };
}

export function getLastActiveAccount(): Account | null {
  const db = getDatabase();
  const row = db.getFirstSync<any>(
    'SELECT * FROM accounts WHERE archived = 0 ORDER BY created_at DESC LIMIT 1;'
  );
  if (!row) return null;
  return {
    ...row,
    archived: Boolean(row.archived),
    balance: calculateAccountBalance(row.id, row.initial_balance),
  };
}

export function createAccount(data: {
  name: string;
  type: AccountType;
  currency: string;
  initial_balance?: number;
  color?: string;
  icon?: string;
  note?: string;
}): Account {
  const db = getDatabase();
  const id = generateUUID();
  const now = new Date().toISOString();
  const initialBalance = data.initial_balance ?? 0;
  const currency = data.currency.toUpperCase();

  db.runSync(
    `INSERT INTO accounts (id, name, type, currency, initial_balance, color, icon, note, archived, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
    [
      id,
      data.name,
      data.type,
      currency,
      initialBalance,
      data.color || null,
      data.icon || '💳',
      data.note || null,
      now,
      now,
    ]
  );

  return getAccount(id)!;
}

export function updateAccount(
  id: string,
  data: {
    name?: string;
    type?: AccountType;
    initial_balance?: number;
    icon?: string | null;
    color?: string | null;
    note?: string | null;
    archived?: boolean;
  }
): Account {
  const db = getDatabase();
  const existing = getAccount(id);
  if (!existing) {
    throw new Error('Account not found.');
  }

  const updates: string[] = [];
  const params: any[] = [];

  if (data.name !== undefined) {
    const trimmed = data.name.trim();
    if (!trimmed) throw new Error('Account name cannot be empty.');
    updates.push('name = ?');
    params.push(trimmed);
  }
  if (data.type !== undefined) {
    updates.push('type = ?');
    params.push(data.type);
  }
  if (data.initial_balance !== undefined) {
    if (!Number.isFinite(data.initial_balance)) {
      throw new Error('Initial balance must be a valid number.');
    }
    updates.push('initial_balance = ?');
    params.push(data.initial_balance);
  }
  if (data.icon !== undefined) {
    updates.push('icon = ?');
    params.push(data.icon || null);
  }
  if (data.color !== undefined) {
    updates.push('color = ?');
    params.push(data.color || null);
  }
  if (data.note !== undefined) {
    updates.push('note = ?');
    params.push(data.note ? data.note.trim() : null);
  }
  if (data.archived !== undefined) {
    updates.push('archived = ?');
    params.push(data.archived ? 1 : 0);
  }

  if (updates.length > 0) {
    const now = new Date().toISOString();
    updates.push('updated_at = ?');
    params.push(now, id);
    db.runSync(`UPDATE accounts SET ${updates.join(', ')} WHERE id = ?;`, params);
  }

  return getAccount(id)!;
}

export function calculateAccountBalance(accountId: string, initialBalance: number): number {
  const db = getDatabase();
  const expenseRow = db.getFirstSync<{ total: number | null }>(
    `SELECT sum(amount) as total FROM transactions
     WHERE account_id = ? AND type = 'expense' AND is_deleted = 0;`,
    [accountId]
  );
  const incomeRow = db.getFirstSync<{ total: number | null }>(
    `SELECT sum(amount) as total FROM transactions
     WHERE account_id = ? AND type = 'income' AND is_deleted = 0;`,
    [accountId]
  );
  const transferOutRow = db.getFirstSync<{ total: number | null }>(
    `SELECT sum(amount) as total FROM transactions
     WHERE account_id = ? AND type = 'transfer' AND is_deleted = 0;`,
    [accountId]
  );
  const transferInRow = db.getFirstSync<{ total: number | null }>(
    `SELECT sum(amount) as total FROM transactions
     WHERE to_account_id = ? AND type = 'transfer' AND is_deleted = 0;`,
    [accountId]
  );

  const expenses = expenseRow?.total ?? 0;
  const income = incomeRow?.total ?? 0;
  const transferOut = transferOutRow?.total ?? 0;
  const transferIn = transferInRow?.total ?? 0;

  return initialBalance + income - expenses - transferOut + transferIn;
}

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------

export function listTransactions(limit = 100, offset = 0, accountId?: string): Transaction[] {
  const db = getDatabase();
  let where = 'WHERE t.is_deleted = 0';
  const params: any[] = [];

  if (accountId) {
    where += ' AND (t.account_id = ? OR t.to_account_id = ?)';
    params.push(accountId, accountId);
  }

  params.push(limit, offset);

  const sql = `
    SELECT
      t.*,
      a.name as account_name,
      ta.name as to_account_name,
      c.name as category_name,
      c.icon as category_icon
    FROM transactions t
    LEFT JOIN accounts a ON t.account_id = a.id
    LEFT JOIN accounts ta ON t.to_account_id = ta.id
    LEFT JOIN categories c ON t.category_id = c.id
    ${where}
    ORDER BY t.timestamp_unix DESC
    LIMIT ? OFFSET ?;
  `;

  const rows = db.getAllSync<any>(sql, params);
  return rows.map((r) => ({
    ...r,
    is_deleted: Boolean(r.is_deleted),
  }));
}

export function getTransaction(id: string): Transaction | null {
  const db = getDatabase();
  const row = db.getFirstSync<any>(
    `SELECT
       t.*,
       a.name as account_name,
       ta.name as to_account_name,
       c.name as category_name,
       c.icon as category_icon
     FROM transactions t
     LEFT JOIN accounts a ON t.account_id = a.id
     LEFT JOIN accounts ta ON t.to_account_id = ta.id
     LEFT JOIN categories c ON t.category_id = c.id
     WHERE t.id = ? AND t.is_deleted = 0;`,
    [id]
  );
  if (!row) return null;

  let categoryPath: string | null = row.category_name || null;
  if (row.category_id) {
    const pathMap = buildCategoryPathMap(listCategories(true));
    categoryPath = pathMap.get(row.category_id) || row.category_name || null;
  }

  return {
    ...row,
    is_deleted: Boolean(row.is_deleted),
    category_path: categoryPath,
  };
}

export function createTransaction(data: {
  amount: number;
  type?: TransactionType;
  accountId?: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  payee?: string | null;
  note?: string | null;
  tags?: string[];
  locationName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}): Transaction {
  const db = getDatabase();
  const type = data.type || 'expense';

  let account: Account | null = null;
  if (data.accountId) {
    account = getAccount(data.accountId);
  } else {
    account = getLastActiveAccount();
  }

  if (!account) {
    throw new Error('No active account found. Please create an account first.');
  }

  const currency = account.currency;

  let categoryId = data.categoryId;
  if (!categoryId && type !== 'transfer') {
    const defaultCat = getDefaultCategory(type);
    categoryId = defaultCat ? defaultCat.id : null;
  }

  const now = new Date();
  const dateStr = getCurrentDateString();
  const timeStr = getCurrentTimeString();
  const tzStr = getSystemTimezoneString();
  const timestampUnix = Math.floor(now.getTime() / 1000);
  const isoNow = now.toISOString();

  const id = generateUUID();
  const tagsJson = JSON.stringify(data.tags || []);

  db.runSync(
    `INSERT INTO transactions (
      id, type, amount, currency, exchange_rate, converted_amount,
      account_id, to_account_id, category_id,
      date, time, timezone, timestamp_unix,
      payee, note, tags, attachments, location_name, latitude, longitude,
      created_at, updated_at, is_deleted
    ) VALUES (
      ?, ?, ?, ?, 1.0, ?,
      ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, NULL, ?, ?, ?,
      ?, ?, 0
    );`,
    [
      id,
      type,
      data.amount,
      currency,
      data.amount,
      account.id,
      data.toAccountId || null,
      categoryId || null,
      dateStr,
      timeStr,
      tzStr,
      timestampUnix,
      data.payee || null,
      data.note || null,
      tagsJson,
      data.locationName || null,
      data.latitude ?? null,
      data.longitude ?? null,
      isoNow,
      isoNow,
    ]
  );

  return getTransaction(id)!;
}

export interface LocationGuess {
  accountId: string | null;
  accountName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  matchCount: number;
  radiusMeters: number;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function pickTypicalId(
  items: Array<{ id: string; timestamp: number }>
): string | null {
  if (items.length === 0) return null;
  const counts = new Map<string, { count: number; latestTs: number }>();
  for (const item of items) {
    const prev = counts.get(item.id);
    if (prev) {
      prev.count += 1;
      if (item.timestamp > prev.latestTs) prev.latestTs = item.timestamp;
    } else {
      counts.set(item.id, { count: 1, latestTs: item.timestamp });
    }
  }
  let bestId: string | null = null;
  let bestCount = -1;
  let bestTs = -1;
  for (const [id, stat] of counts.entries()) {
    if (stat.count > bestCount || (stat.count === bestCount && stat.latestTs > bestTs)) {
      bestId = id;
      bestCount = stat.count;
      bestTs = stat.latestTs;
    }
  }
  return bestId;
}

export function guessDefaultsFromLocation(
  latitude: number,
  longitude: number,
  radiusMeters = 20,
  txnType: TransactionType = 'expense'
): LocationGuess {
  const db = getDatabase();
  // Fast bounding-box prefilter (~0.0004 deg is ~44m at equator, safely covers 20m radius)
  const latDelta = Math.max(radiusMeters / 111000, 0.0003);
  const cosLat = Math.max(Math.cos((latitude * Math.PI) / 180), 0.1);
  const lonDelta = latDelta / cosLat;

  const rows = db.getAllSync<any>(
    `SELECT
       t.account_id,
       t.category_id,
       t.type,
       t.latitude,
       t.longitude,
       t.timestamp_unix,
       a.name as account_name,
       a.archived as account_archived,
       c.name as category_name,
       c.archived as category_archived
     FROM transactions t
     LEFT JOIN accounts a ON t.account_id = a.id
     LEFT JOIN categories c ON t.category_id = c.id
     WHERE t.is_deleted = 0
       AND t.latitude IS NOT NULL
       AND t.longitude IS NOT NULL
       AND t.latitude BETWEEN ? AND ?
       AND t.longitude BETWEEN ? AND ?;`,
    [latitude - latDelta, latitude + latDelta, longitude - lonDelta, longitude + lonDelta]
  );

  const nearby = rows.filter(
    (r) => haversineMeters(latitude, longitude, Number(r.latitude), Number(r.longitude)) <= radiusMeters
  );

  if (nearby.length === 0) {
    return {
      accountId: null,
      accountName: null,
      categoryId: null,
      categoryName: null,
      matchCount: 0,
      radiusMeters,
    };
  }

  const accountItems = nearby
    .filter((r) => r.account_id && !r.account_archived)
    .map((r) => ({ id: String(r.account_id), timestamp: Number(r.timestamp_unix || 0) }));
  const guessedAccountId = pickTypicalId(accountItems);
  const accountMatch = guessedAccountId
    ? nearby.find((r) => String(r.account_id) === guessedAccountId)
    : null;

  const categoryItems = nearby
    .filter((r) => r.category_id && !r.category_archived && r.type === txnType)
    .map((r) => ({ id: String(r.category_id), timestamp: Number(r.timestamp_unix || 0) }));
  const guessedCategoryId = pickTypicalId(categoryItems);
  const categoryMatch = guessedCategoryId
    ? nearby.find((r) => String(r.category_id) === guessedCategoryId)
    : null;

  return {
    accountId: guessedAccountId,
    accountName: accountMatch?.account_name || null,
    categoryId: guessedCategoryId,
    categoryName: categoryMatch?.category_name || null,
    matchCount: nearby.length,
    radiusMeters,
  };
}

export function updateTransaction(
  id: string,
  data: {
    payee?: string | null;
    note?: string | null;
    categoryId?: string | null;
  }
): Transaction {
  const db = getDatabase();
  const updates: string[] = [];
  const params: any[] = [];

  if (data.payee !== undefined) {
    updates.push('payee = ?');
    params.push(data.payee ? data.payee.trim() : null);
  }
  if (data.note !== undefined) {
    updates.push('note = ?');
    params.push(data.note ? data.note.trim() : null);
  }
  if (data.categoryId !== undefined) {
    updates.push('category_id = ?');
    params.push(data.categoryId || null);
  }

  if (updates.length > 0) {
    const now = new Date().toISOString();
    updates.push('updated_at = ?');
    params.push(now, id);
    db.runSync(`UPDATE transactions SET ${updates.join(', ')} WHERE id = ?;`, params);
  }

  return getTransaction(id)!;
}

export function deleteTransaction(id: string): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.runSync(
    'UPDATE transactions SET is_deleted = 1, updated_at = ? WHERE id = ?;',
    [now, id]
  );
}
