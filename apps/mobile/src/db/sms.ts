import { getDatabase, generateUUID } from './sqlite';
import {
  AccountBalanceWarning,
  AccountSmsBinding,
  Category,
  SmsSuggestion,
  SmsSuggestionStatus,
  Transaction,
  TransactionType,
} from './types';
import { filterCategoriesByType, getDefaultCategory, listCategories } from './categories';
import {
  createTransaction,
  deleteTransaction,
  getAccount,
  guessCategoryByAmount,
  listAccounts,
} from './repo';

export function getAccountSmsBinding(accountId: string): AccountSmsBinding | null {
  const db = getDatabase();
  const row = db.getFirstSync<any>(
    'SELECT * FROM account_sms_bindings WHERE account_id = ?;',
    [accountId]
  );
  return row || null;
}

export function listSmsBindings(): AccountSmsBinding[] {
  const db = getDatabase();
  return db.getAllSync<AccountSmsBinding>(
    'SELECT * FROM account_sms_bindings ORDER BY updated_at DESC;'
  );
}

export function bindAccountSmsThread(data: {
  accountId: string;
  threadId: string;
  senderAddress: string;
  minDateMs: number;
}): AccountSmsBinding {
  const db = getDatabase();
  const now = new Date().toISOString();

  // Clear previous pending suggestions if switching to a different thread
  const prev = getAccountSmsBinding(data.accountId);
  if (
    prev &&
    prev.sender_address.trim().toUpperCase() !== data.senderAddress.trim().toUpperCase()
  ) {
    db.runSync(
      "DELETE FROM sms_suggestions WHERE account_id = ? AND status = 'pending';",
      [data.accountId]
    );
  }

  db.runSync(
    `INSERT INTO account_sms_bindings (
      account_id, thread_id, sender_address, min_date_ms,
      last_sms_balance, last_sms_balance_currency, last_sms_balance_date_ms, dismissed_balance_date_ms,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)
    ON CONFLICT(account_id) DO UPDATE SET
      thread_id = excluded.thread_id,
      sender_address = excluded.sender_address,
      min_date_ms = excluded.min_date_ms,
      last_sms_balance = NULL,
      last_sms_balance_currency = NULL,
      last_sms_balance_date_ms = NULL,
      dismissed_balance_date_ms = NULL,
      updated_at = excluded.updated_at;`,
    [
      data.accountId,
      data.threadId.trim(),
      data.senderAddress.trim(),
      Math.max(0, Math.floor(data.minDateMs)),
      now,
      now,
    ]
  );

  // Remove any pending suggestions older than newly chosen minDateMs
  db.runSync(
    "DELETE FROM sms_suggestions WHERE account_id = ? AND status = 'pending' AND sms_date_ms < ?;",
    [data.accountId, Math.max(0, Math.floor(data.minDateMs))]
  );

  return getAccountSmsBinding(data.accountId)!;
}

export function unbindAccountSmsThread(accountId: string): void {
  const db = getDatabase();
  db.runSync('DELETE FROM account_sms_bindings WHERE account_id = ?;', [accountId]);
  db.runSync(
    "DELETE FROM sms_suggestions WHERE account_id = ? AND status = 'pending';",
    [accountId]
  );
}

export function updateAccountSmsBalance(
  accountId: string,
  balance: number,
  currency: string,
  smsDateMs: number
): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.runSync(
    `UPDATE account_sms_bindings
     SET last_sms_balance = ?, last_sms_balance_currency = ?, last_sms_balance_date_ms = ?, updated_at = ?
     WHERE account_id = ?;`,
    [balance, currency.toUpperCase(), Math.floor(smsDateMs), now, accountId]
  );
}

export function dismissAccountBalanceWarning(accountId: string): void {
  const db = getDatabase();
  const binding = getAccountSmsBinding(accountId);
  if (!binding || !binding.last_sms_balance_date_ms) return;
  db.runSync(
    'UPDATE account_sms_bindings SET dismissed_balance_date_ms = ?, updated_at = ? WHERE account_id = ?;',
    [binding.last_sms_balance_date_ms, new Date().toISOString(), accountId]
  );
}

export function listAccountBalanceWarnings(accountId?: string): AccountBalanceWarning[] {
  const bindings = listSmsBindings();
  if (bindings.length === 0) return [];
  const activeAccounts = listAccounts(false);
  const accMap = new Map(activeAccounts.map((a) => [a.id, a]));

  const warnings: AccountBalanceWarning[] = [];
  for (const b of bindings) {
    if (accountId && b.account_id !== accountId) continue;
    const acc = accMap.get(b.account_id);
    if (!acc) continue;
    if (
      b.last_sms_balance == null ||
      !b.last_sms_balance_currency ||
      b.last_sms_balance_currency.toUpperCase() !== acc.currency.toUpperCase()
    ) {
      continue;
    }
    if (
      b.last_sms_balance_date_ms != null &&
      b.dismissed_balance_date_ms === b.last_sms_balance_date_ms
    ) {
      continue;
    }

    const appBal = Math.round((acc.balance ?? 0) * 100) / 100;
    const smsBal = Math.round(Number(b.last_sms_balance) * 100) / 100;
    const diff = Math.round((smsBal - appBal) * 100) / 100;
    if (Math.abs(diff) >= 0.01) {
      warnings.push({
        account_id: acc.id,
        account_name: acc.name,
        account_icon: acc.icon || '💳',
        currency: acc.currency,
        app_balance: appBal,
        sms_balance: smsBal,
        diff,
        sms_date_ms: Number(b.last_sms_balance_date_ms || 0),
        sender_address: b.sender_address,
      });
    }
  }
  return warnings;
}

export function applyOneTapBalanceAdjustment(accountId: string): Transaction | null {
  const warnings = listAccountBalanceWarnings(accountId);
  const w = warnings[0];
  if (!w || Math.abs(w.diff) < 0.01) return null;

  const isPositive = w.diff > 0;
  return createTransaction({
    accountId: w.account_id,
    type: isPositive ? 'income' : 'expense',
    amount: Math.abs(w.diff),
    payee: 'Balance Adjustment (SMS)',
    note: `Reconciled app balance (${w.app_balance.toFixed(2)} ${w.currency}) to ${w.sender_address} SMS balance (${w.sms_balance.toFixed(2)} ${w.currency})`,
  });
}

export interface AccountTransactionStats {
  count: number;
  latestTimestampUnix: number | null;
  latestDate: string | null;
  latestTime: string | null;
}

export interface MatchableAccountTransaction {
  id: string;
  type: TransactionType;
  effectiveDirection: 'inflow' | 'outflow';
  amount: number;
  date: string;
  time: string | null;
  timestamp_unix: number;
  payee: string | null;
}

export function getAccountTransactionStats(accountId: string): AccountTransactionStats {
  const db = getDatabase();
  const countRow = db.getFirstSync<{ count: number }>(
    'SELECT COUNT(*) as count FROM transactions WHERE (account_id = ? OR to_account_id = ?) AND is_deleted = 0;',
    [accountId, accountId]
  );
  const count = Number(countRow?.count ?? 0);
  if (count === 0) {
    return { count: 0, latestTimestampUnix: null, latestDate: null, latestTime: null };
  }
  const latest = db.getFirstSync<{
    timestamp_unix: number;
    date: string;
    time: string | null;
  }>(
    `SELECT timestamp_unix, date, time FROM transactions
     WHERE (account_id = ? OR to_account_id = ?) AND is_deleted = 0
     ORDER BY timestamp_unix DESC LIMIT 1;`,
    [accountId, accountId]
  );
  return {
    count,
    latestTimestampUnix: latest ? Number(latest.timestamp_unix) : null,
    latestDate: latest?.date || null,
    latestTime: latest?.time || null,
  };
}

export function listMatchableTransactionsForAccount(
  accountId: string
): {
  transactions: MatchableAccountTransaction[];
  alreadyLinkedTxnIds: Set<string>;
} {
  const db = getDatabase();
  const rows = db.getAllSync<any>(
    `SELECT id, type, account_id, to_account_id, amount, date, time, timestamp_unix, payee
     FROM transactions
     WHERE (account_id = ? OR to_account_id = ?) AND is_deleted = 0
     ORDER BY timestamp_unix ASC;`,
    [accountId, accountId]
  );

  const linkedRows = db.getAllSync<{ transaction_id: string }>(
    'SELECT transaction_id FROM sms_suggestions WHERE account_id = ? AND transaction_id IS NOT NULL;',
    [accountId]
  );
  const alreadyLinkedTxnIds = new Set(linkedRows.map((r) => String(r.transaction_id)));

  const transactions: MatchableAccountTransaction[] = rows.map((r) => {
    const tType = r.type as TransactionType;
    const isInflow =
      tType === 'income' || (tType === 'transfer' && String(r.to_account_id) === accountId);
    return {
      id: String(r.id),
      type: tType,
      effectiveDirection: isInflow ? 'inflow' : 'outflow',
      amount: Number(r.amount),
      date: String(r.date),
      time: r.time ? String(r.time) : null,
      timestamp_unix: Number(r.timestamp_unix),
      payee: r.payee ? String(r.payee) : null,
    };
  });

  return { transactions, alreadyLinkedTxnIds };
}

export function enrichTransactionPayeeIfBlank(
  transactionId: string,
  merchant: string | null | undefined
): boolean {
  const clean = merchant?.trim();
  if (!clean) return false;
  const db = getDatabase();
  const existing = db.getFirstSync<{ type: string; payee: string | null }>(
    'SELECT type, payee FROM transactions WHERE id = ? AND is_deleted = 0;',
    [transactionId]
  );
  if (!existing || existing.type === 'transfer') return false;
  if (existing.payee && existing.payee.trim().length > 0) return false;

  db.runSync(
    'UPDATE transactions SET payee = ?, updated_at = ? WHERE id = ?;',
    [clean, new Date().toISOString(), transactionId]
  );
  return true;
}

export function listPendingSmsSuggestions(accountId?: string): SmsSuggestion[] {
  const db = getDatabase();
  const params: any[] = [];
  let extraWhere = '';
  if (accountId) {
    extraWhere = ' AND s.account_id = ?';
    params.push(accountId);
  }
  const rows = db.getAllSync<any>(
    `SELECT
       s.*,
       a.name as account_name,
       a.icon as account_icon,
       c.name as category_name,
       c.icon as category_icon,
       dt.amount as duplicate_txn_amount,
       dt.date as duplicate_txn_date,
       dt.time as duplicate_txn_time,
       dt.payee as duplicate_txn_payee
     FROM sms_suggestions s
     INNER JOIN accounts a ON s.account_id = a.id
     LEFT JOIN categories c ON s.category_id = c.id
     LEFT JOIN transactions dt ON s.duplicate_of_txn_id = dt.id AND dt.is_deleted = 0
     WHERE s.status = 'pending' AND a.archived = 0${extraWhere}
     ORDER BY s.sms_date_ms DESC;`,
    params
  );
  return rows.map((r) => ({
    ...r,
    amount: Number(r.amount),
    sms_date_ms: Number(r.sms_date_ms),
    original_amount: r.original_amount != null ? Number(r.original_amount) : null,
    remaining_balance: r.remaining_balance != null ? Number(r.remaining_balance) : null,
    duplicate_of_txn_id:
      r.duplicate_of_txn_id && r.duplicate_txn_amount != null
        ? String(r.duplicate_of_txn_id)
        : null,
    duplicate_txn_amount:
      r.duplicate_txn_amount != null ? Number(r.duplicate_txn_amount) : null,
  }));
}

export function getAccountSmsStatusMap(
  accountId: string
): Map<string, { id: string; status: SmsSuggestionStatus; transaction_id: string | null }> {
  const db = getDatabase();
  const rows = db.getAllSync<any>(
    'SELECT id, sms_id, status, transaction_id FROM sms_suggestions WHERE account_id = ?;',
    [accountId]
  );
  const map = new Map<
    string,
    { id: string; status: SmsSuggestionStatus; transaction_id: string | null }
  >();
  for (const r of rows) {
    map.set(String(r.sms_id), {
      id: String(r.id),
      status: r.status as SmsSuggestionStatus,
      transaction_id: r.transaction_id ? String(r.transaction_id) : null,
    });
  }
  return map;
}

const KEYWORD_RULES: Array<{ pattern: RegExp; targets: string[] }> = [
  {
    pattern: /\b(coffee|espresso|caffeine|shavi|lui coffee|early bird|walkers|iveria cafe|cowork cafe|ska)\b/i,
    targets: ['coffee shops & cafes', 'food & dining'],
  },
  {
    pattern: /\b(goodwill|spar|nikora|carrefour|agrohub|belmarti|clean house|ambari|vake retail|savachro)\b/i,
    targets: ['groceries', 'food & dining'],
  },
  {
    pattern: /\b(wolt|glovo|khinkali|restaurant|restogrupi|chinese|chika|tamarind|1984)\b/i,
    targets: ['restaurants & dining out', 'fast food & takeout', 'food & dining'],
  },
  {
    pattern: /\b(yandex|bolt|uber|taxi)\b/i,
    targets: ['rideshare & taxis', 'transportation'],
  },
  {
    pattern: /\b(tbilisi bus|tbilisi minibus|tbilisi cable car|tbilisi transit|tbilisi metro|metro_tbilisi)\b/i,
    targets: ['public transit', 'transportation'],
  },
  {
    pattern: /\b(aversi|gpp|gpc|psp|pharm|eurostom|clinic|dental)\b/i,
    targets: ['pharmacy & medication', 'health & wellness'],
  },
  {
    pattern: /\b(silknet|magticom|cellfie|geocell|google one)\b/i,
    targets: ['internet & phone', 'internet', 'mobile phone', 'utilities'],
  },
  {
    pattern: /\b(telmico|tbilisi energy|georgian water|tbilservice)\b/i,
    targets: ['electricity', 'utilities'],
  },
  {
    pattern: /\b(youtube|netflix|spotify|kinoafisha|cavea|botanical|tennis)\b/i,
    targets: ['entertainment & leisure'],
  },
  {
    pattern: /\b(ozon|temu|iherb|mymarket|alta|gorgia|brico|domino|biblus|roses|openai|barbershop|beauty)\b/i,
    targets: ['shopping & electronics', 'shopping & goods'],
  },
];

export function guessCategoryForSms(
  accountId: string,
  type: TransactionType,
  amount: number,
  merchant: string | null,
  kind: string
): string | null {
  if (type === 'transfer') return null;
  const db = getDatabase();
  const allCats = listCategories(false);
  const validCats = filterCategoriesByType(allCats, type);
  const validIds = new Set(validCats.map((c) => c.id));

  // 1. Historical exact payee match
  if (merchant) {
    const past = db.getFirstSync<{ category_id: string }>(
      `SELECT category_id FROM transactions
       WHERE is_deleted = 0 AND type = ? AND LOWER(TRIM(payee)) = LOWER(TRIM(?)) AND category_id IS NOT NULL
       ORDER BY timestamp_unix DESC LIMIT 1;`,
      [type, merchant]
    );
    if (past?.category_id && validIds.has(past.category_id)) {
      return past.category_id;
    }
  }

  // 2. Kind / merchant keyword match
  const findByNames = (names: string[]): Category | undefined => {
    for (const target of names) {
      const hit = validCats.find((c) => c.name.trim().toLowerCase() === target);
      if (hit) return hit;
    }
    for (const target of names) {
      const hit = validCats.find((c) => c.name.trim().toLowerCase().includes(target));
      if (hit) return hit;
    }
    return undefined;
  };

  if (type === 'income') {
    if (kind === 'interest_income') {
      const hit = findByNames(['interest & yield', 'investments & dividends']);
      if (hit) return hit.id;
    }
    if (kind === 'refund') {
      const hit = findByNames(['refunds & reimbursements', 'other income']);
      if (hit) return hit.id;
    }
  } else if (merchant) {
    for (const rule of KEYWORD_RULES) {
      if (rule.pattern.test(merchant)) {
        const hit = findByNames(rule.targets);
        if (hit) return hit.id;
      }
    }
  }

  // 3. Account + amount history match
  const amtGuess = guessCategoryByAmount(accountId, amount, type);
  if (amtGuess.categoryId && validIds.has(amtGuess.categoryId)) {
    return amtGuess.categoryId;
  }

  // 4. Default category for type
  return getDefaultCategory(type)?.id || validCats[0]?.id || null;
}

export function upsertSmsSuggestion(data: {
  smsId: string;
  accountId: string;
  senderAddress: string;
  smsDateMs: number;
  date: string;
  time: string;
  type: TransactionType;
  amount: number;
  currency: string;
  originalAmount?: number | null;
  originalCurrency?: string | null;
  merchant?: string | null;
  merchantRaw?: string | null;
  categoryId?: string | null;
  remainingBalance?: number | null;
  balanceCurrency?: string | null;
  note?: string | null;
  rawBody: string;
  ruleId: string;
  status?: SmsSuggestionStatus;
  transactionId?: string | null;
  duplicateOfTxnId?: string | null;
}): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  const id = generateUUID();
  const status: SmsSuggestionStatus = data.status || 'pending';

  db.runSync(
    `INSERT OR IGNORE INTO sms_suggestions (
      id, sms_id, account_id, sender_address, sms_date_ms, date, time,
      type, amount, currency, original_amount, original_currency,
      merchant, merchant_raw, category_id, remaining_balance, balance_currency,
      note, raw_body, rule_id, status, transaction_id, duplicate_of_txn_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      id,
      data.smsId,
      data.accountId,
      data.senderAddress,
      Math.floor(data.smsDateMs),
      data.date,
      data.time,
      data.type,
      data.amount,
      data.currency,
      data.originalAmount ?? null,
      data.originalCurrency ?? null,
      data.merchant ?? null,
      data.merchantRaw ?? null,
      data.categoryId ?? null,
      data.remainingBalance ?? null,
      data.balanceCurrency ?? null,
      data.note ?? null,
      data.rawBody,
      data.ruleId,
      status,
      data.transactionId ?? null,
      data.duplicateOfTxnId ?? null,
      now,
      now,
    ]
  );
}

export function linkSmsSuggestionToExisting(suggestionId: string): void {
  const db = getDatabase();
  const row = db.getFirstSync<{
    id: string;
    merchant: string | null;
    duplicate_of_txn_id: string | null;
  }>(
    'SELECT id, merchant, duplicate_of_txn_id FROM sms_suggestions WHERE id = ?;',
    [suggestionId]
  );
  if (!row) return;

  if (row.duplicate_of_txn_id) {
    enrichTransactionPayeeIfBlank(row.duplicate_of_txn_id, row.merchant);
  }

  db.runSync(
    `UPDATE sms_suggestions
     SET status = 'matched_existing', transaction_id = COALESCE(duplicate_of_txn_id, transaction_id), updated_at = ?
     WHERE id = ?;`,
    [new Date().toISOString(), suggestionId]
  );
}

export function markSmsReversed(accountId: string, smsId: string, senderAddress: string, smsDateMs: number, rawBody: string): void {
  const db = getDatabase();
  const existing = db.getFirstSync<{ id: string; status: string; transaction_id: string | null }>(
    'SELECT id, status, transaction_id FROM sms_suggestions WHERE account_id = ? AND sms_id = ?;',
    [accountId, smsId]
  );
  const now = new Date().toISOString();

  if (existing) {
    if (existing.status === 'accepted' && existing.transaction_id) {
      deleteTransaction(existing.transaction_id);
    }
    db.runSync(
      "UPDATE sms_suggestions SET status = 'reversed', updated_at = ? WHERE id = ?;",
      [now, existing.id]
    );
    return;
  }

  const acc = getAccount(accountId);
  upsertSmsSuggestion({
    smsId,
    accountId,
    senderAddress,
    smsDateMs,
    date: '1970-01-01',
    time: '00:00:00',
    type: 'expense',
    amount: 0,
    currency: acc?.currency || 'GEL',
    rawBody,
    ruleId: 'REVERSED_TOMBSTONE',
    status: 'reversed',
  });
}

export function updateSmsSuggestionCategory(id: string, categoryId: string): void {
  const db = getDatabase();
  db.runSync(
    'UPDATE sms_suggestions SET category_id = ?, updated_at = ? WHERE id = ?;',
    [categoryId, new Date().toISOString(), id]
  );
}

export function acceptSmsSuggestion(id: string): Transaction {
  const db = getDatabase();
  const row = db.getFirstSync<any>('SELECT * FROM sms_suggestions WHERE id = ?;', [id]);
  if (!row) {
    throw new Error('Suggestion not found.');
  }

  const txn = createTransaction({
    accountId: row.account_id,
    type: row.type as TransactionType,
    amount: Number(row.amount),
    categoryId: row.category_id || null,
    date: row.date,
    time: row.time,
    payee: row.merchant || null,
    note: row.note || null,
    tags: ['sms'],
  });

  db.runSync(
    "UPDATE sms_suggestions SET status = 'accepted', transaction_id = ?, updated_at = ? WHERE id = ?;",
    [txn.id, new Date().toISOString(), id]
  );

  return txn;
}

export function dismissSmsSuggestion(id: string): void {
  const db = getDatabase();
  db.runSync(
    "UPDATE sms_suggestions SET status = 'dismissed', updated_at = ? WHERE id = ?;",
    [new Date().toISOString(), id]
  );
}

export function dismissAllPendingSmsSuggestions(accountId?: string): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  if (accountId) {
    db.runSync(
      "UPDATE sms_suggestions SET status = 'dismissed', updated_at = ? WHERE status = 'pending' AND account_id = ?;",
      [now, accountId]
    );
  } else {
    db.runSync(
      "UPDATE sms_suggestions SET status = 'dismissed', updated_at = ? WHERE status = 'pending';",
      [now]
    );
  }
}
