import { getDatabase, generateUUID } from './sqlite';
import { Account, Category, Transaction, TransactionType, AccountType } from './types';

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
// Categories
// ---------------------------------------------------------------------------

export function listCategories(includeArchived = false): Category[] {
  const db = getDatabase();
  const sql = `
    SELECT * FROM categories
    ${includeArchived ? '' : 'WHERE archived = 0'}
    ORDER BY name ASC;
  `;
  const rows = db.getAllSync<any>(sql);
  return rows.map((r) => ({
    ...r,
    is_system: Boolean(r.is_system),
    archived: Boolean(r.archived),
  }));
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
      c.name as category_name,
      c.icon as category_icon
    FROM transactions t
    LEFT JOIN accounts a ON t.account_id = a.id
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

export function createTransaction(data: {
  amount: number;
  type?: TransactionType;
  accountId?: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  payee?: string | null;
  note?: string | null;
  tags?: string[];
}): Transaction {
  const db = getDatabase();
  const type = data.type || 'expense';

  // 1. Resolve Account (Default to last active account if none provided)
  let account: Account | null = null;
  if (data.accountId) {
    account = getAccount(data.accountId);
  } else {
    account = getLastActiveAccount();
  }

  if (!account) {
    throw new Error('No active account found. Please create an account first.');
  }

  // 2. Strict Single Currency per Account invariant:
  const currency = account.currency;

  // 3. Resolve Category (Default to 'Other' or 'Other Income')
  let categoryId = data.categoryId;
  if (!categoryId && type !== 'transfer') {
    const defaultCat = getDefaultCategory(type);
    categoryId = defaultCat ? defaultCat.id : null;
  }

  // 4. Capture current system date, time, timezone, timestamp_unix automatically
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
      ?, ?, ?, NULL, NULL, NULL, NULL,
      ?, ?, 0
    );`,
    [
      id,
      type,
      data.amount,
      currency,
      data.amount, // converted_amount equals amount (exchange_rate = 1.0)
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
      isoNow,
      isoNow,
    ]
  );

  const row = db.getFirstSync<any>(
    `SELECT t.*, a.name as account_name, c.name as category_name, c.icon as category_icon
     FROM transactions t
     LEFT JOIN accounts a ON t.account_id = a.id
     LEFT JOIN categories c ON t.category_id = c.id
     WHERE t.id = ?;`,
    [id]
  );

  return {
    ...row,
    is_deleted: Boolean(row.is_deleted),
  };
}

export function deleteTransaction(id: string): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.runSync(
    'UPDATE transactions SET is_deleted = 1, updated_at = ? WHERE id = ?;',
    [now, id]
  );
}
