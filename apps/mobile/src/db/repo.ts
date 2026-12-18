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
export {
  addCalendarDays,
  advanceRecurringDate,
  isRecurringOccurrenceDueNow,
  getRecurringTransaction,
  listRecurringTransactions,
  listRecurringSeriesHistory,
  createRecurringTransaction,
  updateRecurringTransaction,
  deleteRecurringTransaction,
  processAutoSubmitRecurring,
  listPendingApprovalRecurring,
  approveRecurringOccurrence,
  skipRecurringOccurrence,
  shiftNextAndKeepSchedule,
  shiftNextAndAlterSchedule,
  formatRecurrenceSummary,
} from './recurring';
export {
  getAccountSmsBinding,
  listSmsBindings,
  bindAccountSmsThread,
  unbindAccountSmsThread,
  updateAccountSmsBalance,
  dismissAccountBalanceWarning,
  listAccountBalanceWarnings,
  applyOneTapBalanceAdjustment,
  listPendingSmsSuggestions,
  updateSmsSuggestionCategory,
  acceptSmsSuggestion,
  dismissSmsSuggestion,
  dismissAllPendingSmsSuggestions,
  getAccountTransactionStats,
  linkSmsSuggestionToExisting,
} from './sms';
export type { AccountTransactionStats } from './sms';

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

/**
 * Normalizes HH:MM or HH:MM:SS into strict HH:MM:SS. Falls back to 00:00:00 if missing.
 */
export function normalizeTimeString(timeStr?: string | null): string {
  if (!timeStr) return '00:00:00';
  const trimmed = timeStr.trim();
  const full = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(trimmed);
  if (full) {
    const h = Math.max(0, Math.min(23, Number(full[1])));
    const m = Math.max(0, Math.min(59, Number(full[2])));
    const s = Math.max(0, Math.min(59, Number(full[3])));
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  const hm = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (hm) {
    const h = Math.max(0, Math.min(23, Number(hm[1])));
    const m = Math.max(0, Math.min(59, Number(hm[2])));
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
  }
  return '00:00:00';
}

/**
 * Automatically computes Unix epoch seconds from YYYY-MM-DD, HH:MM[:SS], and ±HH:MM timezone.
 */
export function computeTimestampUnix(
  dateStr: string,
  timeStr?: string | null,
  tzStr?: string | null
): number {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!dateMatch) {
    return Math.floor(Date.now() / 1000);
  }
  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);

  const normalizedTime = normalizeTimeString(timeStr);
  const timeMatch = /^(\d{2}):(\d{2}):(\d{2})$/.exec(normalizedTime);
  const hour = timeMatch ? Number(timeMatch[1]) : 0;
  const minute = timeMatch ? Number(timeMatch[2]) : 0;
  const second = timeMatch ? Number(timeMatch[3]) : 0;

  const tz =
    tzStr && /^[+-]\d{2}:\d{2}$/.test(tzStr.trim())
      ? tzStr.trim()
      : getSystemTimezoneString();
  const tzSign = tz[0] === '-' ? -1 : 1;
  const tzHours = Number(tz.slice(1, 3));
  const tzMinutes = Number(tz.slice(4, 6));
  const offsetSeconds = tzSign * (tzHours * 3600 + tzMinutes * 60);

  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  return Math.floor(utcMs / 1000) - offsetSeconds;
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

export function getMedianAccountFromTransactions(): Account | null {
  const db = getDatabase();
  const rows = db.getAllSync<any>(
    `SELECT t.account_id, t.timestamp_unix
     FROM transactions t
     INNER JOIN accounts a ON t.account_id = a.id
     WHERE t.is_deleted = 0 AND a.archived = 0;`
  );
  if (rows.length === 0) return null;
  const bestId = pickTypicalId(
    rows.map((r) => ({ id: String(r.account_id), timestamp: Number(r.timestamp_unix || 0) }))
  );
  return bestId ? getAccount(bestId) : null;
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

export interface ExpenseCategoryRow {
  category_id: string | null;
  category_name: string;
  category_icon: string | null;
  category_color: string | null;
  currency: string;
  amount: number;
}

export function listExpensesLastNDays(days = 30, accountId?: string): ExpenseCategoryRow[] {
  const db = getDatabase();
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - Math.max(1, days - 1));
  const pad = (n: number) => String(n).padStart(2, '0');
  const cutoffYmd = `${cutoffDate.getFullYear()}-${pad(cutoffDate.getMonth() + 1)}-${pad(cutoffDate.getDate())}`;

  let where = "WHERE t.is_deleted = 0 AND t.type = 'expense' AND t.date >= ?";
  const params: any[] = [cutoffYmd];
  if (accountId) {
    where += ' AND t.account_id = ?';
    params.push(accountId);
  }

  const rows = db.getAllSync<any>(
    `SELECT
       t.category_id,
       COALESCE(c.name, 'Other') as category_name,
       c.icon as category_icon,
       c.color as category_color,
       t.currency,
       SUM(t.amount) as total_amount
     FROM transactions t
     LEFT JOIN categories c ON t.category_id = c.id
     ${where}
     GROUP BY t.category_id, COALESCE(c.name, 'Other'), c.icon, c.color, t.currency;`,
    params
  );

  return rows.map((r) => ({
    category_id: r.category_id ? String(r.category_id) : null,
    category_name: String(r.category_name || 'Other'),
    category_icon: r.category_icon ? String(r.category_icon) : null,
    category_color: r.category_color ? String(r.category_color) : null,
    currency: String(r.currency),
    amount: Number(r.total_amount || 0),
  }));
}

export function listTransactionsByRecurring(
  recurringId: string,
  seriesId?: string | null
): Transaction[] {
  const db = getDatabase();
  const sql = seriesId
    ? `SELECT
         t.*,
         a.name as account_name,
         ta.name as to_account_name,
         c.name as category_name,
         c.icon as category_icon
       FROM transactions t
       LEFT JOIN accounts a ON t.account_id = a.id
       LEFT JOIN accounts ta ON t.to_account_id = ta.id
       LEFT JOIN categories c ON t.category_id = c.id
       WHERE t.is_deleted = 0
         AND (
           t.recurring_id = ?
           OR t.recurring_id IN (SELECT id FROM recurring_transactions WHERE series_id = ?)
         )
       ORDER BY t.timestamp_unix DESC;`
    : `SELECT
         t.*,
         a.name as account_name,
         ta.name as to_account_name,
         c.name as category_name,
         c.icon as category_icon
       FROM transactions t
       LEFT JOIN accounts a ON t.account_id = a.id
       LEFT JOIN accounts ta ON t.to_account_id = ta.id
       LEFT JOIN categories c ON t.category_id = c.id
       WHERE t.is_deleted = 0 AND t.recurring_id = ?
       ORDER BY t.timestamp_unix DESC;`;

  const params = seriesId ? [recurringId, seriesId] : [recurringId];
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
  date?: string;
  time?: string | null;
  timezone?: string | null;
  payee?: string | null;
  note?: string | null;
  tags?: string[];
  locationName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  recurringId?: string | null;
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
  const dateStr = data.date && /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : getCurrentDateString();
  const timeStr = data.time ? normalizeTimeString(data.time) : getCurrentTimeString();
  const tzStr =
    data.timezone && /^[+-]\d{2}:\d{2}$/.test(data.timezone)
      ? data.timezone
      : getSystemTimezoneString();
  const timestampUnix =
    data.date || data.time || data.timezone
      ? computeTimestampUnix(dateStr, timeStr, tzStr)
      : Math.floor(now.getTime() / 1000);
  const isoNow = now.toISOString();

  const id = generateUUID();
  const tagsJson = JSON.stringify(data.tags || []);

  db.runSync(
    `INSERT INTO transactions (
      id, type, amount, currency, exchange_rate, converted_amount,
      account_id, to_account_id, category_id,
      date, time, timezone, timestamp_unix,
      payee, note, tags, attachments, location_name, latitude, longitude, recurring_id,
      created_at, updated_at, is_deleted
    ) VALUES (
      ?, ?, ?, ?, 1.0, ?,
      ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, NULL, ?, ?, ?, ?,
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
      data.recurringId || null,
      isoNow,
      isoNow,
    ]
  );

  return getTransaction(id)!;
}

export interface LocationGuess {
  accountId: string | null;
  accountName: string | null;
  type: TransactionType | null;
  categoryId: string | null;
  categoryName: string | null;
  matchCount: number;
  radiusMeters: number;
}

export interface AccountGuess {
  type: TransactionType | null;
  categoryId: string | null;
  matchCount: number;
}

export interface AmountGuess {
  type: TransactionType | null;
  categoryId: string | null;
  categoryName: string | null;
  matchCount: number;
}

export interface SpendingPlacePin {
  id: string;
  latitude: number;
  longitude: number;
  label: string;
  totalByCurrency: Record<string, number>;
  transactionCount: number;
  transactions: Array<{
    id: string;
    amount: number;
    currency: string;
    payee: string | null;
    category_name: string | null;
    category_icon: string | null;
    date: string;
  }>;
}

// ---------------------------------------------------------------------------
// Base Currency Setting
// ---------------------------------------------------------------------------

export function getFirstAccountCurrency(): string | null {
  const db = getDatabase();
  const row = db.getFirstSync<{ currency: string }>(
    'SELECT currency FROM accounts ORDER BY created_at ASC LIMIT 1;'
  );
  return row?.currency ? row.currency.toUpperCase() : null;
}

export function getSavedBaseCurrency(): string | null {
  const db = getDatabase();
  const row = db.getFirstSync<{ value: string }>(
    "SELECT value FROM sync_meta WHERE key = 'base_currency';"
  );
  return row?.value ? row.value.toUpperCase() : null;
}

export function getBaseCurrency(): string {
  return getSavedBaseCurrency() || getFirstAccountCurrency() || 'USD';
}

export function setBaseCurrency(currency: string): string {
  const db = getDatabase();
  const code = currency.trim().toUpperCase();
  db.runSync(
    "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('base_currency', ?);",
    [code]
  );
  return code;
}

export function isLocationGuessEnabled(): boolean {
  const db = getDatabase();
  const row = db.getFirstSync<{ value: string }>(
    "SELECT value FROM sync_meta WHERE key = 'location_guess_enabled';"
  );
  if (!row) return true;
  return row.value !== 'false' && row.value !== '0';
}

export function setLocationGuessEnabled(enabled: boolean): boolean {
  const db = getDatabase();
  db.runSync(
    "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('location_guess_enabled', ?);",
    [enabled ? 'true' : 'false']
  );
  return enabled;
}

export const MIN_LOCATION_GUESS_MATCHES = 3;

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
  radiusMeters = 20
): LocationGuess {
  const db = getDatabase();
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

  if (nearby.length < MIN_LOCATION_GUESS_MATCHES) {
    return {
      accountId: null,
      accountName: null,
      type: null,
      categoryId: null,
      categoryName: null,
      matchCount: nearby.length,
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

  const typeItems = nearby
    .filter((r) => r.type === 'expense' || r.type === 'income')
    .map((r) => ({ id: String(r.type), timestamp: Number(r.timestamp_unix || 0) }));
  const guessedType = (pickTypicalId(typeItems) as TransactionType | null) || 'expense';

  const categoryItems = nearby
    .filter((r) => r.category_id && !r.category_archived && r.type === guessedType)
    .map((r) => ({ id: String(r.category_id), timestamp: Number(r.timestamp_unix || 0) }));
  const guessedCategoryId = pickTypicalId(categoryItems);
  const categoryMatch = guessedCategoryId
    ? nearby.find((r) => String(r.category_id) === guessedCategoryId)
    : null;

  return {
    accountId: guessedAccountId,
    accountName: accountMatch?.account_name || null,
    type: guessedType,
    categoryId: guessedCategoryId,
    categoryName: categoryMatch?.category_name || null,
    matchCount: nearby.length,
    radiusMeters,
  };
}

export function guessFromAccount(
  accountId: string,
  preferredType?: TransactionType
): AccountGuess {
  const db = getDatabase();
  const rows = db.getAllSync<any>(
    `SELECT
       t.type,
       t.category_id,
       t.timestamp_unix,
       c.archived as category_archived
     FROM transactions t
     LEFT JOIN categories c ON t.category_id = c.id
     WHERE t.is_deleted = 0
       AND t.account_id = ?
       AND t.type IN ('expense', 'income');`,
    [accountId]
  );

  if (rows.length === 0) {
    return { type: null, categoryId: null, matchCount: 0 };
  }

  if (preferredType === 'expense' || preferredType === 'income') {
    const typedRows = rows.filter((r) => r.type === preferredType);
    if (typedRows.length === 0) {
      return { type: preferredType, categoryId: null, matchCount: 0 };
    }
    const categoryItems = typedRows
      .filter((r) => r.category_id && !r.category_archived)
      .map((r) => ({ id: String(r.category_id), timestamp: Number(r.timestamp_unix || 0) }));
    const guessedCategoryId = pickTypicalId(categoryItems);
    return {
      type: preferredType,
      categoryId: guessedCategoryId,
      matchCount: typedRows.length,
    };
  }

  const typeItems = rows.map((r) => ({
    id: String(r.type),
    timestamp: Number(r.timestamp_unix || 0),
  }));
  const guessedType = pickTypicalId(typeItems) as TransactionType | null;

  const categoryItems = rows
    .filter((r) => r.category_id && !r.category_archived && (!guessedType || r.type === guessedType))
    .map((r) => ({ id: String(r.category_id), timestamp: Number(r.timestamp_unix || 0) }));
  const guessedCategoryId = pickTypicalId(categoryItems);

  return {
    type: guessedType,
    categoryId: guessedCategoryId,
    matchCount: rows.length,
  };
}

export function guessCategoryByAmount(
  accountId: string,
  amount: number,
  preferredType?: TransactionType
): AmountGuess {
  const db = getDatabase();
  const rows = db.getAllSync<any>(
    `SELECT
       t.type,
       t.category_id,
       t.timestamp_unix,
       c.name as category_name,
       c.archived as category_archived
     FROM transactions t
     LEFT JOIN categories c ON t.category_id = c.id
     WHERE t.is_deleted = 0
       AND t.account_id = ?
       AND t.type IN ('expense', 'income')
       AND ABS(t.amount - ?) < 0.005
       AND t.category_id IS NOT NULL
       AND (c.archived IS NULL OR c.archived = 0);`,
    [accountId, amount]
  );

  if (rows.length === 0) {
    return { type: null, categoryId: null, categoryName: null, matchCount: 0 };
  }

  if (preferredType) {
    const typeFiltered = rows.filter((r) => r.type === preferredType);
    if (typeFiltered.length === 0) {
      return { type: preferredType, categoryId: null, categoryName: null, matchCount: 0 };
    }
    const categoryItems = typeFiltered.map((r) => ({
      id: String(r.category_id),
      timestamp: Number(r.timestamp_unix || 0),
    }));
    const guessedCategoryId = pickTypicalId(categoryItems);
    const match = guessedCategoryId
      ? typeFiltered.find((r) => String(r.category_id) === guessedCategoryId)
      : null;
    return {
      type: preferredType,
      categoryId: guessedCategoryId,
      categoryName: match?.category_name || null,
      matchCount: typeFiltered.length,
    };
  }

  const pool = rows;

  const typeItems = pool.map((r) => ({
    id: String(r.type),
    timestamp: Number(r.timestamp_unix || 0),
  }));
  const guessedType = pickTypicalId(typeItems) as TransactionType | null;

  const categoryItems = pool
    .filter((r) => !guessedType || r.type === guessedType)
    .map((r) => ({ id: String(r.category_id), timestamp: Number(r.timestamp_unix || 0) }));
  const guessedCategoryId = pickTypicalId(categoryItems);
  const match = guessedCategoryId
    ? pool.find((r) => String(r.category_id) === guessedCategoryId)
    : null;

  return {
    type: guessedType,
    categoryId: guessedCategoryId,
    categoryName: match?.category_name || null,
    matchCount: pool.length,
  };
}

export function listSpendingPlacesNear(
  latitude: number,
  longitude: number,
  radiusMeters = 3000
): SpendingPlacePin[] {
  const db = getDatabase();
  const latDelta = radiusMeters / 111000 + 0.002;
  const cosLat = Math.max(Math.cos((latitude * Math.PI) / 180), 0.1);
  const lonDelta = latDelta / cosLat;

  const rows = db.getAllSync<any>(
    `SELECT
       t.id,
       t.amount,
       t.currency,
       t.payee,
       t.location_name,
       t.latitude,
       t.longitude,
       t.date,
       t.timestamp_unix,
       c.name as category_name,
       c.icon as category_icon
     FROM transactions t
     LEFT JOIN categories c ON t.category_id = c.id
     WHERE t.is_deleted = 0
       AND t.type = 'expense'
       AND t.latitude IS NOT NULL
       AND t.longitude IS NOT NULL
       AND t.latitude BETWEEN ? AND ?
       AND t.longitude BETWEEN ? AND ?
     ORDER BY t.timestamp_unix DESC;`,
    [latitude - latDelta, latitude + latDelta, longitude - lonDelta, longitude + lonDelta]
  );

  const withinRadius = rows.filter(
    (r) => haversineMeters(latitude, longitude, Number(r.latitude), Number(r.longitude)) <= radiusMeters
  );

  // Cluster transactions within ~25 meters into place pins
  const CLUSTER_METERS = 25;
  const pins: SpendingPlacePin[] = [];

  for (const row of withinRadius) {
    const lat = Number(row.latitude);
    const lon = Number(row.longitude);
    const amount = Number(row.amount);
    const curr = String(row.currency).toUpperCase();

    let cluster = pins.find(
      (p) => haversineMeters(p.latitude, p.longitude, lat, lon) <= CLUSTER_METERS
    );

    if (!cluster) {
      cluster = {
        id: String(row.id),
        latitude: lat,
        longitude: lon,
        label: row.location_name || row.payee || row.category_name || 'Spending spot',
        totalByCurrency: {},
        transactionCount: 0,
        transactions: [],
      };
      pins.push(cluster);
    }

    cluster.totalByCurrency[curr] = (cluster.totalByCurrency[curr] || 0) + amount;
    cluster.transactionCount += 1;
    cluster.transactions.push({
      id: String(row.id),
      amount,
      currency: curr,
      payee: row.payee || null,
      category_name: row.category_name || null,
      category_icon: row.category_icon || null,
      date: String(row.date),
    });
  }

  return pins;
}

export function updateTransaction(
  id: string,
  data: {
    type?: TransactionType;
    amount?: number;
    accountId?: string;
    toAccountId?: string | null;
    categoryId?: string | null;
    date?: string;
    time?: string | null;
    timezone?: string | null;
    payee?: string | null;
    note?: string | null;
    locationName?: string | null;
    latitude?: number | null;
    longitude?: number | null;
  }
): Transaction {
  const db = getDatabase();
  const existing = getTransaction(id);
  if (!existing) {
    throw new Error('Transaction not found.');
  }

  const nextType: TransactionType = data.type ?? existing.type;
  const nextAccountId = data.accountId ?? existing.account_id;
  const nextAccount = getAccount(nextAccountId);
  if (!nextAccount) {
    throw new Error('Account not found.');
  }

  const nextAmount = data.amount !== undefined ? data.amount : Number(existing.amount);
  if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
    throw new Error('Amount must be a positive number.');
  }

  const updates: string[] = [];
  const params: any[] = [];

  if (data.type !== undefined) {
    updates.push('type = ?');
    params.push(nextType);
  }

  if (data.amount !== undefined) {
    updates.push('amount = ?', 'exchange_rate = 1.0', 'converted_amount = ?');
    params.push(nextAmount, nextAmount);
  }

  if (data.accountId !== undefined) {
    updates.push('account_id = ?', 'currency = ?');
    params.push(nextAccount.id, nextAccount.currency);
  }

  if (nextType === 'transfer') {
    const nextToAccountId =
      data.toAccountId !== undefined ? data.toAccountId : existing.to_account_id || null;
    if (!nextToAccountId) {
      throw new Error('Select a destination account for this transfer.');
    }
    if (nextToAccountId === nextAccount.id) {
      throw new Error('Source and destination accounts must be different.');
    }
    const targetAccount = getAccount(nextToAccountId);
    if (!targetAccount) {
      throw new Error('Destination account not found.');
    }
    if (targetAccount.currency !== nextAccount.currency) {
      throw new Error('Transfers must be between accounts with the same currency.');
    }
    if (data.toAccountId !== undefined || data.type !== undefined) {
      updates.push('to_account_id = ?');
      params.push(nextToAccountId);
    }
    if (data.type !== undefined || data.categoryId !== undefined) {
      updates.push('category_id = ?');
      params.push(null);
    }
  } else {
    if (data.type !== undefined || data.toAccountId !== undefined) {
      updates.push('to_account_id = ?');
      params.push(null);
    }
    if (data.categoryId !== undefined) {
      updates.push('category_id = ?');
      params.push(data.categoryId || null);
    } else if (data.type !== undefined && existing.type === 'transfer' && !existing.category_id) {
      const defaultCat = getDefaultCategory(nextType);
      updates.push('category_id = ?');
      params.push(defaultCat ? defaultCat.id : null);
    }
  }

  if (data.date !== undefined || data.time !== undefined || data.timezone !== undefined) {
    const nextDate = data.date !== undefined ? data.date.trim() : existing.date;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      throw new Error('Date must use YYYY-MM-DD format.');
    }
    const nextTime =
      data.time !== undefined
        ? normalizeTimeString(data.time)
        : normalizeTimeString(existing.time);
    const nextTz =
      data.timezone !== undefined && data.timezone
        ? data.timezone.trim()
        : existing.timezone || getSystemTimezoneString();
    const nextUnix = computeTimestampUnix(nextDate, nextTime, nextTz);

    updates.push('date = ?', 'time = ?', 'timezone = ?', 'timestamp_unix = ?');
    params.push(nextDate, nextTime, nextTz, nextUnix);
  }

  if (data.payee !== undefined) {
    updates.push('payee = ?');
    params.push(data.payee ? data.payee.trim() : null);
  }
  if (data.note !== undefined) {
    updates.push('note = ?');
    params.push(data.note ? data.note.trim() : null);
  }
  if (data.locationName !== undefined) {
    updates.push('location_name = ?');
    params.push(data.locationName ? data.locationName.trim() : null);
  }
  if (data.latitude !== undefined) {
    updates.push('latitude = ?');
    params.push(data.latitude);
  }
  if (data.longitude !== undefined) {
    updates.push('longitude = ?');
    params.push(data.longitude);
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
