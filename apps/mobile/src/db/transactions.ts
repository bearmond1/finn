import type { SQLiteBindValue } from 'expo-sqlite';
import { getDatabase, generateUUID } from './sqlite';
import { Account, Transaction, TransactionType } from './types';
import { getAccount, getLastActiveAccount, validateTransferAccounts } from './accounts';
import { buildCategoryPathMap, getDefaultCategory, listCategoriesRaw } from './categories';
import {
  rankPayeeSuggestions,
  type PayeeHistoryRow,
  type PayeeSuggestion,
} from './payee-suggestions-math';
import { getCachedOrFallbackRates } from '@/services/exchange-rates';
import {
  computeConvertedAmount,
  computeExchangeRate,
  getExchangeRateBetween,
  roundRate,
} from '@/services/fx-math';
import {
  computeTimestampUnix,
  getCurrentDateString,
  getCurrentTimeString,
  getSystemTimezoneString,
  isValidTimezoneOffset,
  isValidYmd,
  normalizeTimeString,
} from '@/utils/datetime';
import { round2 } from '@/utils/format';

export interface ExpenseCategoryRow {
  category_id: string | null;
  category_name: string;
  category_icon: string | null;
  category_color: string | null;
  currency: string;
  amount: number;
}

export type TransactionSortOption =
  | 'date_desc'
  | 'date_asc'
  | 'amount_desc'
  | 'amount_asc'
  | 'payee_asc';

export interface TransactionQueryFilter {
  search?: string;
  accountId?: string;
  categoryIds?: string[];
  type?: TransactionType;
  dateFrom?: string;
  dateTo?: string;
  minAmount?: number;
  maxAmount?: number;
}

export interface FilteredTransactionsCurrencyTotal {
  currency: string;
  income: number;
  expense: number;
  transfer: number;
  count: number;
}

export interface FilteredTransactionsSummary {
  totalCount: number;
  byCurrency: FilteredTransactionsCurrencyTotal[];
}

interface TransactionDbRow extends Omit<Transaction, 'is_deleted' | 'category_path'> {
  is_deleted: number;
}

const TXN_SELECT_SQL = `
  SELECT
    t.*,
    a.name as account_name,
    a.currency as account_currency,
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

function buildFilterWhere(filter: TransactionQueryFilter): {
  whereSql: string;
  params: SQLiteBindValue[];
} {
  const clauses: string[] = ['t.is_deleted = 0'];
  const params: SQLiteBindValue[] = [];

  if (filter.accountId) {
    clauses.push('(t.account_id = ? OR t.to_account_id = ?)');
    params.push(filter.accountId, filter.accountId);
  }
  if (filter.type) {
    clauses.push('t.type = ?');
    params.push(filter.type);
  }
  if (filter.categoryIds && filter.categoryIds.length > 0) {
    const placeholders = filter.categoryIds.map(() => '?').join(', ');
    clauses.push(`t.category_id IN (${placeholders})`);
    params.push(...filter.categoryIds);
  }
  if (filter.dateFrom && isValidYmd(filter.dateFrom)) {
    clauses.push('t.date >= ?');
    params.push(filter.dateFrom);
  }
  if (filter.dateTo && isValidYmd(filter.dateTo)) {
    clauses.push('t.date <= ?');
    params.push(filter.dateTo);
  }
  if (filter.minAmount !== undefined && Number.isFinite(filter.minAmount)) {
    clauses.push('t.amount >= ?');
    params.push(filter.minAmount);
  }
  if (filter.maxAmount !== undefined && Number.isFinite(filter.maxAmount)) {
    clauses.push('t.amount <= ?');
    params.push(filter.maxAmount);
  }
  if (filter.search && filter.search.trim().length > 0) {
    const pattern = `%${filter.search.trim().toLowerCase()}%`;
    clauses.push(
      `(LOWER(COALESCE(t.payee, '')) LIKE ?
        OR LOWER(COALESCE(t.note, '')) LIKE ?
        OR LOWER(COALESCE(c.name, '')) LIKE ?
        OR LOWER(COALESCE(a.name, '')) LIKE ?
        OR LOWER(COALESCE(ta.name, '')) LIKE ?
        OR LOWER(COALESCE(t.location_name, '')) LIKE ?
        OR LOWER(COALESCE(t.tags, '')) LIKE ?)`
    );
    params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
  }

  return {
    whereSql: `WHERE ${clauses.join(' AND ')}`,
    params,
  };
}

function buildSortOrderBy(sort: TransactionSortOption): string {
  switch (sort) {
    case 'date_asc':
      return 'ORDER BY t.timestamp_unix ASC, t.created_at ASC';
    case 'amount_desc':
      return 'ORDER BY t.converted_amount DESC, t.timestamp_unix DESC';
    case 'amount_asc':
      return 'ORDER BY t.converted_amount ASC, t.timestamp_unix DESC';
    case 'payee_asc':
      return `ORDER BY
        CASE WHEN TRIM(COALESCE(t.payee, '')) = '' THEN 1 ELSE 0 END ASC,
        LOWER(COALESCE(t.payee, c.name, '')) ASC,
        t.timestamp_unix DESC`;
    case 'date_desc':
    default:
      return 'ORDER BY t.timestamp_unix DESC, t.created_at DESC';
  }
}

export function queryTransactions(
  filter: TransactionQueryFilter = {},
  sort: TransactionSortOption = 'date_desc',
  limit = 50,
  offset = 0
): Transaction[] {
  const db = getDatabase();
  const { whereSql, params } = buildFilterWhere(filter);
  const orderBySql = buildSortOrderBy(sort);
  const sql = `
    ${TXN_SELECT_SQL}
    ${whereSql}
    ${orderBySql}
    LIMIT ? OFFSET ?;
  `;
  return db
    .getAllSync<TransactionDbRow>(sql, [...params, limit, offset])
    .map(mapTransactionRow);
}

export function summarizeFilteredTransactions(
  filter: TransactionQueryFilter = {}
): FilteredTransactionsSummary {
  const db = getDatabase();
  const { whereSql, params } = buildFilterWhere(filter);
  const rows = db.getAllSync<{
    currency: string;
    income_sum: number | null;
    expense_sum: number | null;
    transfer_sum: number | null;
    txn_count: number;
  }>(
    `SELECT
       COALESCE(a.currency, t.currency) AS currency,
       SUM(CASE WHEN t.type = 'income' THEN t.converted_amount ELSE 0 END) AS income_sum,
       SUM(CASE WHEN t.type = 'expense' THEN t.converted_amount ELSE 0 END) AS expense_sum,
       SUM(CASE WHEN t.type = 'transfer' THEN t.converted_amount ELSE 0 END) AS transfer_sum,
       COUNT(*) AS txn_count
     FROM transactions t
     LEFT JOIN accounts a ON t.account_id = a.id
     LEFT JOIN accounts ta ON t.to_account_id = ta.id
     LEFT JOIN categories c ON t.category_id = c.id
     ${whereSql}
     GROUP BY COALESCE(a.currency, t.currency);`,
    params
  );

  let totalCount = 0;
  const byCurrency: FilteredTransactionsCurrencyTotal[] = rows.map((r) => {
    const count = Number(r.txn_count || 0);
    totalCount += count;
    return {
      currency: String(r.currency),
      income: Number(r.income_sum || 0),
      expense: Number(r.expense_sum || 0),
      transfer: Number(r.transfer_sum || 0),
      count,
    };
  });

  return { totalCount, byCurrency };
}

export function listExpensesInRange(
  startYmd: string,
  endYmd: string,
  accountId?: string
): ExpenseCategoryRow[] {
  const db = getDatabase();
  let where = "WHERE t.is_deleted = 0 AND t.type = 'expense' AND t.date >= ? AND t.date <= ?";
  const params: SQLiteBindValue[] = [startYmd, endYmd];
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
       COALESCE(a.currency, t.currency) as currency,
       SUM(t.converted_amount) as total_amount
     FROM transactions t
     LEFT JOIN accounts a ON t.account_id = a.id
     LEFT JOIN categories c ON t.category_id = c.id
     ${where}
     GROUP BY t.category_id, COALESCE(c.name, 'Other'), c.icon, c.color, COALESCE(a.currency, t.currency);`,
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

export function listExpensesLastNDays(days = 30, accountId?: string): ExpenseCategoryRow[] {
  const today = new Date();
  const cutoffDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  cutoffDate.setDate(cutoffDate.getDate() - Math.max(1, days - 1));
  return listExpensesInRange(getCurrentDateString(cutoffDate), getCurrentDateString(today), accountId);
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
  currency?: string;
  exchangeRate?: number;
  convertedAmount?: number;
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

  const accCurrency = account.currency.toUpperCase();
  const requestedCurrency = data.currency ? data.currency.trim().toUpperCase() : accCurrency;
  const txnCurrency = type === 'transfer' || !requestedCurrency ? accCurrency : requestedCurrency;

  let exchangeRate = 1.0;
  let convertedAmount = data.amount;

  if (txnCurrency !== accCurrency) {
    const hasExplicitRate =
      data.exchangeRate !== undefined && Number.isFinite(data.exchangeRate) && data.exchangeRate > 0;
    const hasExplicitConverted =
      data.convertedAmount !== undefined &&
      Number.isFinite(data.convertedAmount) &&
      data.convertedAmount > 0;

    if (hasExplicitRate && hasExplicitConverted) {
      exchangeRate = roundRate(data.exchangeRate!);
      convertedAmount = round2(data.convertedAmount!);
    } else if (hasExplicitConverted) {
      convertedAmount = round2(data.convertedAmount!);
      exchangeRate = computeExchangeRate(data.amount, convertedAmount);
    } else if (hasExplicitRate) {
      exchangeRate = roundRate(data.exchangeRate!);
      convertedAmount = computeConvertedAmount(data.amount, exchangeRate);
    } else {
      const fx = getCachedOrFallbackRates(accCurrency);
      exchangeRate = getExchangeRateBetween(txnCurrency, accCurrency, fx.rates);
      convertedAmount = computeConvertedAmount(data.amount, exchangeRate);
    }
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
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?,
      ?, ?, ?, ?,
      ?, ?, ?, NULL, ?, ?, ?, ?,
      ?, ?, 0
    );`,
    [
      id,
      type,
      data.amount,
      txnCurrency,
      exchangeRate,
      convertedAmount,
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
    currency?: string;
    exchangeRate?: number;
    convertedAmount?: number;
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
    recurringId?: string | null;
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

  if (data.accountId !== undefined) {
    updates.push('account_id = ?');
    params.push(nextAccount.id);
  }

  const accCurrency = nextAccount.currency.toUpperCase();
  const prevAccountCurrency = (existing.account_currency || accCurrency).toUpperCase();
  const prevCurrency = existing.currency.toUpperCase();
  const requestedCurrency =
    data.currency !== undefined ? data.currency.trim().toUpperCase() : prevCurrency;
  const nextCurrency = nextType === 'transfer' ? accCurrency : requestedCurrency || accCurrency;

  const currencyOrMoneyTouched =
    data.amount !== undefined ||
    data.currency !== undefined ||
    data.accountId !== undefined ||
    data.exchangeRate !== undefined ||
    data.convertedAmount !== undefined ||
    (data.type !== undefined && nextType === 'transfer');

  if (currencyOrMoneyTouched) {
    let nextRate = 1.0;
    let nextConverted = nextAmount;

    if (nextCurrency !== accCurrency) {
      if (data.exchangeRate !== undefined && data.convertedAmount !== undefined) {
        if (!Number.isFinite(data.exchangeRate) || data.exchangeRate <= 0) {
          throw new Error('Conversion rate must be a positive number.');
        }
        if (!Number.isFinite(data.convertedAmount) || data.convertedAmount <= 0) {
          throw new Error('Converted amount must be a positive number.');
        }
        nextRate = roundRate(data.exchangeRate);
        nextConverted = round2(data.convertedAmount);
      } else if (data.exchangeRate !== undefined) {
        if (!Number.isFinite(data.exchangeRate) || data.exchangeRate <= 0) {
          throw new Error('Conversion rate must be a positive number.');
        }
        nextRate = roundRate(data.exchangeRate);
        nextConverted = computeConvertedAmount(nextAmount, nextRate);
      } else if (data.convertedAmount !== undefined) {
        if (!Number.isFinite(data.convertedAmount) || data.convertedAmount <= 0) {
          throw new Error('Converted amount must be a positive number.');
        }
        nextConverted = round2(data.convertedAmount);
        nextRate = computeExchangeRate(nextAmount, nextConverted);
      } else if (nextCurrency !== prevCurrency || accCurrency !== prevAccountCurrency) {
        const fx = getCachedOrFallbackRates(accCurrency);
        nextRate = getExchangeRateBetween(nextCurrency, accCurrency, fx.rates);
        nextConverted = computeConvertedAmount(nextAmount, nextRate);
      } else {
        const prevRate = Number(existing.exchange_rate);
        nextRate = Number.isFinite(prevRate) && prevRate > 0 ? prevRate : 1.0;
        nextConverted = computeConvertedAmount(nextAmount, nextRate);
      }
    }

    updates.push('amount = ?', 'currency = ?', 'exchange_rate = ?', 'converted_amount = ?');
    params.push(nextAmount, nextCurrency, nextRate, nextConverted);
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
  if (data.recurringId !== undefined) {
    updates.push('recurring_id = ?');
    params.push(data.recurringId || null);
  }

  if (updates.length > 0) {
    const now = new Date().toISOString();
    updates.push('updated_at = ?');
    params.push(now, id);
    db.runSync(`UPDATE transactions SET ${updates.join(', ')} WHERE id = ?;`, params);
  }

  return getTransaction(id)!;
}

export function linkTransactionToRecurring(transactionId: string, recurringId: string): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.runSync(
    'UPDATE transactions SET recurring_id = ?, updated_at = ? WHERE id = ? AND is_deleted = 0;',
    [recurringId, now, transactionId]
  );
}

export function deleteTransaction(id: string): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.runSync('UPDATE transactions SET is_deleted = 1, updated_at = ? WHERE id = ?;', [now, id]);
}

export function restoreTransaction(id: string): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.runSync('UPDATE transactions SET is_deleted = 0, updated_at = ? WHERE id = ?;', [now, id]);
}

export interface AccountDailyDeltaRow {
  account_id: string;
  date: string;
  net_delta: number;
}

export function listAccountDailyDeltasSince(
  startYmd: string,
  accountId?: string
): AccountDailyDeltaRow[] {
  const db = getDatabase();
  const params: SQLiteBindValue[] = [startYmd, startYmd];
  let whereAcc = '';
  if (accountId) {
    whereAcc = 'WHERE account_id = ?';
    params.push(accountId);
  }
  const rows = db.getAllSync<AccountDailyDeltaRow>(
    `SELECT account_id, date, ROUND(SUM(delta), 4) AS net_delta
     FROM (
       SELECT
         account_id,
         date,
         CASE
           WHEN type = 'income' THEN converted_amount
           WHEN type IN ('expense', 'transfer') THEN -converted_amount
           ELSE 0
         END AS delta
       FROM transactions
       WHERE is_deleted = 0 AND date >= ?
       UNION ALL
       SELECT
         to_account_id AS account_id,
         date,
         converted_amount AS delta
       FROM transactions
       WHERE is_deleted = 0 AND type = 'transfer' AND to_account_id IS NOT NULL AND date >= ?
     )
     ${whereAcc}
     GROUP BY account_id, date
     ORDER BY date ASC;`,
    params
  );
  return rows.map((r) => ({
    account_id: String(r.account_id),
    date: String(r.date),
    net_delta: Number(r.net_delta || 0),
  }));
}

export function countTransactionsForAccount(accountId: string): number {
  const db = getDatabase();
  const row = db.getFirstSync<{ count: number }>(
    'SELECT COUNT(*) as count FROM transactions WHERE (account_id = ? OR to_account_id = ?) AND is_deleted = 0;',
    [accountId, accountId]
  );
  return Number(row?.count ?? 0);
}

export function listPayeeSuggestions(
  type: TransactionType,
  query = '',
  limit = 5
): PayeeSuggestion[] {
  if (type === 'transfer') return [];
  const db = getDatabase();
  const rows = db.getAllSync<PayeeHistoryRow>(
    `SELECT
       t.payee,
       t.type,
       t.category_id,
       c.name as category_name,
       c.icon as category_icon,
       t.timestamp_unix
     FROM transactions t
     LEFT JOIN categories c ON t.category_id = c.id
     WHERE t.is_deleted = 0
       AND t.type = ?
       AND TRIM(COALESCE(t.payee, '')) != ''
     ORDER BY t.timestamp_unix DESC
     LIMIT 300;`,
    [type]
  );
  return rankPayeeSuggestions(rows, query, type, limit);
}
