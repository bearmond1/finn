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

interface PendingSmsDeltaItem {
  signedDelta: number;
  smsDateMs: number;
  isPossibleDup: boolean;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

const MIN_BALANCE_ADJUSTMENT_DIFF = 1.0;

function subsetMatchesTargetCents(
  deltasCents: number[],
  targetCents: number,
  toleranceCents = 5
): boolean {
  const reachable = new Set<number>([0]);
  for (const d of deltasCents) {
    if (d === 0) continue;
    const next: number[] = [];
    for (const prev of reachable) {
      const s = prev + d;
      if (Math.abs(s - targetCents) <= toleranceCents) return true;
      if (reachable.size + next.length < 4096) {
        next.push(s);
      }
    }
    for (const s of next) {
      reachable.add(s);
    }
  }
  return false;
}

function isDiffExplainedByPending(
  rawDiff: number,
  pending: PendingSmsDeltaItem[],
  smsDateMs: number
): boolean {
  if (pending.length === 0) return false;

  const sumOf = (items: PendingSmsDeltaItem[]) =>
    round2(items.reduce((acc, item) => acc + item.signedDelta, 0));

  const upTo = smsDateMs > 0 ? pending.filter((p) => p.smsDateMs <= smsDateMs) : pending;
  const nonDup = pending.filter((p) => !p.isPossibleDup);
  const upToNonDup = upTo.filter((p) => !p.isPossibleDup);

  // 1. Total sums (all pending, non-dup pending, and up-to-balance-timestamp subsets)
  // If pending SMS brings residual difference under 1 unit, no adjustment is needed.
  for (const candidateSum of [sumOf(upTo), sumOf(upToNonDup), sumOf(pending), sumOf(nonDup)]) {
    if (Math.abs(rawDiff - candidateSum) < MIN_BALANCE_ADJUSTMENT_DIFF) {
      return true;
    }
  }

  // 2. Any single pending suggestion explains the difference within < 1 unit
  for (const p of pending) {
    if (Math.abs(rawDiff - p.signedDelta) < MIN_BALANCE_ADJUSTMENT_DIFF) {
      return true;
    }
  }

  // 3. Any exact subset of pending suggestions (up to 16 items, ±0.05 tol) explains the difference
  if (pending.length >= 2 && pending.length <= 16) {
    const targetCents = Math.round(rawDiff * 100);
    const allCents = pending.map((p) => Math.round(p.signedDelta * 100));
    if (subsetMatchesTargetCents(allCents, targetCents, 5)) {
      return true;
    }
  }

  return false;
}

export function listAccountBalanceWarnings(accountId?: string): AccountBalanceWarning[] {
  const bindings = listSmsBindings();
  if (bindings.length === 0) return [];
  const db = getDatabase();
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

    const appBal = round2(acc.balance ?? 0);
    const smsBal = round2(Number(b.last_sms_balance));
    const rawDiff = round2(smsBal - appBal);
    if (Math.abs(rawDiff) < MIN_BALANCE_ADJUSTMENT_DIFF) {
      continue;
    }

    const smsDateMs = Number(b.last_sms_balance_date_ms || 0);
    const pendingRows = db.getAllSync<{
      type: string;
      amount: number;
      sms_date_ms: number;
      is_possible_dup: number;
    }>(
      `SELECT
         s.type,
         s.amount,
         s.sms_date_ms,
         CASE WHEN s.duplicate_of_txn_id IS NOT NULL AND dt.id IS NOT NULL THEN 1 ELSE 0 END AS is_possible_dup
       FROM sms_suggestions s
       LEFT JOIN transactions dt ON s.duplicate_of_txn_id = dt.id AND dt.is_deleted = 0
       WHERE s.account_id = ? AND s.status = 'pending';`,
      [acc.id]
    );

    const pendingItems: PendingSmsDeltaItem[] = pendingRows.map((r) => ({
      signedDelta: r.type === 'income' ? Number(r.amount) : -Number(r.amount),
      smsDateMs: Number(r.sms_date_ms || 0),
      isPossibleDup: Boolean(r.is_possible_dup),
    }));

    // Don't suggest balance adjustment if pending SMS suggestion(s) already explain the difference
    if (isDiffExplainedByPending(rawDiff, pendingItems, smsDateMs)) {
      continue;
    }

    // Account for pending SMS suggestions up to the latest SMS balance timestamp
    // (or all pending suggestions if no balance timestamp is stored).
    const upToItems =
      smsDateMs > 0 ? pendingItems.filter((p) => p.smsDateMs <= smsDateMs) : pendingItems;
    const upToNonDupDelta = round2(
      upToItems.filter((p) => !p.isPossibleDup).reduce((sum, p) => sum + p.signedDelta, 0)
    );
    const upToAllDelta = round2(upToItems.reduce((sum, p) => sum + p.signedDelta, 0));

    let accountedPendingDelta = upToNonDupDelta;
    // If including possible-duplicate pending items shrinks the residual without flipping sign,
    // prefer that so unaccepted non-duplicate transactions are accounted for too.
    if (
      Math.abs(upToAllDelta - upToNonDupDelta) >= 0.01 &&
      Math.abs(rawDiff - upToAllDelta) < Math.abs(rawDiff - upToNonDupDelta) &&
      (rawDiff - upToAllDelta) * rawDiff >= 0
    ) {
      accountedPendingDelta = upToAllDelta;
    }

    const effectiveDiff = round2(rawDiff - accountedPendingDelta);
    if (Math.abs(effectiveDiff) < MIN_BALANCE_ADJUSTMENT_DIFF) {
      continue;
    }

    warnings.push({
      account_id: acc.id,
      account_name: acc.name,
      account_icon: acc.icon || '💳',
      currency: acc.currency,
      app_balance: appBal,
      sms_balance: smsBal,
      diff: effectiveDiff,
      pending_delta: accountedPendingDelta,
      sms_date_ms: smsDateMs,
      sender_address: b.sender_address,
    });
  }
  return warnings;
}

export function applyOneTapBalanceAdjustment(accountId: string): Transaction | null {
  const warnings = listAccountBalanceWarnings(accountId);
  const w = warnings[0];
  if (!w || Math.abs(w.diff) < MIN_BALANCE_ADJUSTMENT_DIFF) return null;

  const isPositive = w.diff > 0;
  const pendingNote =
    w.pending_delta && Math.abs(w.pending_delta) >= 0.01
      ? ` (after pending SMS ${w.pending_delta > 0 ? '+' : ''}${w.pending_delta.toFixed(2)} ${w.currency})`
      : '';
  return createTransaction({
    accountId: w.account_id,
    type: isPositive ? 'income' : 'expense',
    amount: Math.abs(w.diff),
    payee: 'Balance Adjustment (SMS)',
    note: `Reconciled app balance (${w.app_balance.toFixed(2)} ${w.currency}) to ${w.sender_address} SMS balance (${w.sms_balance.toFixed(2)} ${w.currency})${pendingNote}`,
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
    location_name: r.location_name ? String(r.location_name) : null,
    latitude: r.latitude != null ? Number(r.latitude) : null,
    longitude: r.longitude != null ? Number(r.longitude) : null,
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
): Map<
  string,
  {
    id: string;
    status: SmsSuggestionStatus;
    transaction_id: string | null;
    latitude: number | null;
    longitude: number | null;
    location_name: string | null;
  }
> {
  const db = getDatabase();
  const rows = db.getAllSync<any>(
    'SELECT id, sms_id, status, transaction_id, latitude, longitude, location_name FROM sms_suggestions WHERE account_id = ?;',
    [accountId]
  );
  const map = new Map<
    string,
    {
      id: string;
      status: SmsSuggestionStatus;
      transaction_id: string | null;
      latitude: number | null;
      longitude: number | null;
      location_name: string | null;
    }
  >();
  for (const r of rows) {
    map.set(String(r.sms_id), {
      id: String(r.id),
      status: r.status as SmsSuggestionStatus,
      transaction_id: r.transaction_id ? String(r.transaction_id) : null,
      latitude: r.latitude != null ? Number(r.latitude) : null,
      longitude: r.longitude != null ? Number(r.longitude) : null,
      location_name: r.location_name ? String(r.location_name) : null,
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
  locationName?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}): string {
  const db = getDatabase();
  const now = new Date().toISOString();
  const id = generateUUID();
  const status: SmsSuggestionStatus = data.status || 'pending';

  db.runSync(
    `INSERT OR IGNORE INTO sms_suggestions (
      id, sms_id, account_id, sender_address, sms_date_ms, date, time,
      type, amount, currency, original_amount, original_currency,
      merchant, merchant_raw, category_id, remaining_balance, balance_currency,
      note, raw_body, rule_id, status, transaction_id, duplicate_of_txn_id,
      location_name, latitude, longitude, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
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
      data.locationName ?? null,
      data.latitude ?? null,
      data.longitude ?? null,
      now,
      now,
    ]
  );
  return id;
}

export function updateSmsSuggestionLocation(
  id: string,
  latitude: number | null,
  longitude: number | null,
  locationName?: string | null
): void {
  const db = getDatabase();
  db.runSync(
    'UPDATE sms_suggestions SET latitude = ?, longitude = ?, location_name = COALESCE(?, location_name), updated_at = ? WHERE id = ?;',
    [latitude, longitude, locationName ?? null, new Date().toISOString(), id]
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
    locationName: row.location_name || null,
    latitude: row.latitude != null ? Number(row.latitude) : null,
    longitude: row.longitude != null ? Number(row.longitude) : null,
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
