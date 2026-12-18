import type { SQLiteBindValue } from 'expo-sqlite';
import { getDatabase, generateUUID } from './sqlite';
import { Account, Transaction, TransactionType } from './types';
import { getAccount, getLastActiveAccount, validateTransferAccounts } from './accounts';
import { buildCategoryPathMap, getDefaultCategory, listCategoriesRaw } from './categories';
import {
  computeTimestampUnix,
  getCurrentDateString,
  getCurrentTimeString,
  getSystemTimezoneString,
  isValidTimezoneOffset,
  isValidYmd,
  normalizeTimeString,
} from '@/utils/datetime';

export interface ExpenseCategoryRow {
  category_id: string | null;
  category_name: string;
  category_icon: string | null;
  category_color: string | null;
  currency: string;
  amount: number;
}

interface TransactionDbRow extends Omit<Transaction, 'is_deleted' | 'category_path'> {
  is_deleted: number;
}

const TXN_SELECT_SQL = `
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
`;

function mapTransactionRow(r: TransactionDbRow): Transaction {
  return {
    ...r,
    is_deleted: Boolean(r.is_deleted),
  };
}

export function listTransactions(limit = 100, offset = 0, accountId?: string): Transaction[] {
  const db = getDatabase();
  let where = 'WHERE t.is_deleted = 0';
  const params: SQLiteBindValue[] = [];

  if (accountId) {
    where += ' AND (t.account_id = ? OR t.to_account_id = ?)';
    params.push(accountId, accountId);
  }

  params.push(limit, offset);

  const sql = `
    ${TXN_SELECT_SQL}
    ${where}
    ORDER BY t.timestamp_unix DESC
    LIMIT ? OFFSET ?;
  `;

  return db.getAllSync<TransactionDbRow>(sql, params).map(mapTransactionRow);
}

export function listExpensesLastNDays(days = 30, accountId?: string): ExpenseCategoryRow[] {
  const db = getDatabase();
  const cutoffDate = new Date();
  cutoffDate.setDate(cutoffDate.getDate() - Math.max(1, days - 1));
  const cutoffYmd = getCurrentDateString(cutoffDate);

  let where = "WHERE t.is_deleted = 0 AND t.type = 'expense' AND t.date >= ?";
  const params: SQLiteBindValue[] = [cutoffYmd];
  if (accountId) {
    where += ' AND t.account_id = ?';
    params.push(accountId);
  }

  const rows = db.getAllSync<{
    category_id: string | null;
    category_name: string | null;
    category_icon: string | null;
    category_color: string | null;
    currency: string;
    total_amount: number | null;
  }>(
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
    ? `${TXN_SELECT_SQL}
       WHERE t.is_deleted = 0
         AND (
           t.recurring_id = ?
           OR t.recurring_id IN (SELECT id FROM recurring_transactions WHERE series_id = ?)
         )
       ORDER BY t.timestamp_unix DESC;`
    : `${TXN_SELECT_SQL}
       WHERE t.is_deleted = 0 AND t.recurring_id = ?
       ORDER BY t.timestamp_unix DESC;`;

  const params: SQLiteBindValue[] = seriesId ? [recurringId, seriesId] : [recurringId];
  return db.getAllSync<TransactionDbRow>(sql, params).map(mapTransactionRow);
}

export function getTransaction(id: string): Transaction | null {
  const db = getDatabase();
  const row = db.getFirstSync<TransactionDbRow>(
    `${TXN_SELECT_SQL}
     WHERE t.id = ? AND t.is_deleted = 0;`,
    [id]
  );
  if (!row) return null;

  let categoryPath: string | null = row.category_name || null;
  if (row.category_id) {
    const pathMap = buildCategoryPathMap(listCategoriesRaw(true));
    categoryPath = pathMap.get(row.category_id) || row.category_name || null;
  }

  return {
    ...mapTransactionRow(row),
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
  const type: TransactionType = data.type || 'expense';

  if (!Number.isFinite(data.amount) || data.amount <= 0) {
    throw new Error('Amount must be a positive number.');
  }

  const account: Account | null = data.accountId
    ? getAccount(data.accountId)
    : getLastActiveAccount();

  if (!account) {
    throw new Error('No active account found. Please create an account first.');
  }

  let toAccountId: string | null = null;
  let categoryId: string | null = data.categoryId ?? null;

  if (type === 'transfer') {
    validateTransferAccounts(account, data.toAccountId);
    toAccountId = data.toAccountId!;
    categoryId = null;
  } else if (!categoryId) {
    const defaultCat = getDefaultCategory(type);
    categoryId = defaultCat ? defaultCat.id : null;
  }

  const now = new Date();
  const dateStr =
    data.date && isValidYmd(data.date) ? data.date.trim() : getCurrentDateString(now);
  const timeStr = data.time ? normalizeTimeString(data.time) : getCurrentTimeString(now);
  const tzStr =
    data.timezone && isValidTimezoneOffset(data.timezone)
      ? data.timezone.trim()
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
      account.currency,
      data.amount,
      account.id,
      toAccountId,
      categoryId,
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
  const params: SQLiteBindValue[] = [];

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
    validateTransferAccounts(nextAccount, nextToAccountId);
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
    if (!isValidYmd(nextDate)) {
      throw new Error('Date must be a valid YYYY-MM-DD calendar date.');
    }
    const nextTime =
      data.time !== undefined
        ? normalizeTimeString(data.time)
        : normalizeTimeString(existing.time);
    const nextTz =
      data.timezone !== undefined && data.timezone && isValidTimezoneOffset(data.timezone)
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
  db.runSync('UPDATE transactions SET is_deleted = 1, updated_at = ? WHERE id = ?;', [now, id]);
}
