import type { SQLiteBindValue } from 'expo-sqlite';
import { getDatabase, generateUUID } from './sqlite';
import { Account, AccountType } from './types';

interface AccountDbRow {
  id: string;
  name: string;
  type: AccountType;
  currency: string;
  initial_balance: number;
  color: string | null;
  icon: string | null;
  note: string | null;
  archived: number;
  created_at: string;
  updated_at: string;
}

function mapAccountRow(r: AccountDbRow, balance: number): Account {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    currency: r.currency,
    initial_balance: Number(r.initial_balance),
    color: r.color,
    icon: r.icon,
    note: r.note,
    archived: Boolean(r.archived),
    created_at: r.created_at,
    updated_at: r.updated_at,
    balance,
  };
}

/**
 * Computes net balance delta for all accounts in 2 compact grouped queries instead of 4N queries.
 */
function getAccountDeltasMap(): Map<string, number> {
  const db = getDatabase();
  const deltas = new Map<string, number>();

  const outRows = db.getAllSync<{ account_id: string; net: number }>(
    `SELECT
       account_id,
       COALESCE(SUM(CASE
         WHEN type = 'income' THEN converted_amount
         WHEN type IN ('expense', 'transfer') THEN -converted_amount
         ELSE 0
       END), 0) as net
     FROM transactions
     WHERE is_deleted = 0
     GROUP BY account_id;`
  );
  for (const r of outRows) {
    deltas.set(r.account_id, Number(r.net || 0));
  }

  const inRows = db.getAllSync<{ to_account_id: string; transfer_in: number }>(
    `SELECT
       to_account_id,
       COALESCE(SUM(converted_amount), 0) as transfer_in
     FROM transactions
     WHERE is_deleted = 0 AND type = 'transfer' AND to_account_id IS NOT NULL
     GROUP BY to_account_id;`
  );
  for (const r of inRows) {
    deltas.set(r.to_account_id, (deltas.get(r.to_account_id) || 0) + Number(r.transfer_in || 0));
  }

  return deltas;
}

export function calculateAccountBalance(accountId: string, initialBalance: number): number {
  const db = getDatabase();
  const row = db.getFirstSync<{ net: number }>(
    `SELECT
       COALESCE(SUM(CASE
         WHEN account_id = ? AND type = 'income' THEN converted_amount
         WHEN account_id = ? AND type IN ('expense', 'transfer') THEN -converted_amount
         WHEN to_account_id = ? AND type = 'transfer' THEN converted_amount
         ELSE 0
       END), 0) as net
     FROM transactions
     WHERE is_deleted = 0
       AND (account_id = ? OR to_account_id = ?);`,
    [accountId, accountId, accountId, accountId, accountId]
  );

  return initialBalance + Number(row?.net ?? 0);
}

export function listAccounts(includeArchived = false): Account[] {
  const db = getDatabase();
  const sql = `
    SELECT * FROM accounts
    ${includeArchived ? '' : 'WHERE archived = 0'}
    ORDER BY created_at ASC;
  `;
  const rows = db.getAllSync<AccountDbRow>(sql);
  if (rows.length === 0) return [];
  const deltas = getAccountDeltasMap();
  return rows.map((r) => mapAccountRow(r, Number(r.initial_balance) + (deltas.get(r.id) || 0)));
}

export function getAccount(id: string): Account | null {
  const db = getDatabase();
  const row = db.getFirstSync<AccountDbRow>('SELECT * FROM accounts WHERE id = ?;', [id]);
  if (!row) return null;
  return mapAccountRow(row, calculateAccountBalance(row.id, Number(row.initial_balance)));
}

export function getLastActiveAccount(): Account | null {
  const db = getDatabase();
  const row = db.getFirstSync<AccountDbRow>(
    'SELECT * FROM accounts WHERE archived = 0 ORDER BY created_at DESC LIMIT 1;'
  );
  if (!row) return null;
  return mapAccountRow(row, calculateAccountBalance(row.id, Number(row.initial_balance)));
}

export function getMedianAccountFromTransactions(): Account | null {
  const db = getDatabase();
  const row = db.getFirstSync<{ account_id: string }>(
    `SELECT t.account_id
     FROM transactions t
     INNER JOIN accounts a ON t.account_id = a.id
     WHERE t.is_deleted = 0 AND a.archived = 0
     GROUP BY t.account_id
     ORDER BY COUNT(*) DESC, MAX(t.timestamp_unix) DESC
     LIMIT 1;`
  );
  return row?.account_id ? getAccount(row.account_id) : null;
}

export function validateTransferAccounts(
  sourceAccount: Account,
  toAccountId: string | null | undefined
): Account {
  if (!toAccountId) {
    throw new Error('Select a destination account for this transfer.');
  }
  if (toAccountId === sourceAccount.id) {
    throw new Error('Source and destination accounts must be different.');
  }
  const targetAccount = getAccount(toAccountId);
  if (!targetAccount) {
    throw new Error('Destination account not found.');
  }
  if (targetAccount.currency !== sourceAccount.currency) {
    throw new Error('Transfers must be between accounts with the same currency.');
  }
  return targetAccount;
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
  const params: SQLiteBindValue[] = [];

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
