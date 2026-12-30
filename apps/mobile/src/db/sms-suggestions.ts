import type { SQLiteBindValue } from 'expo-sqlite';
import { getDatabase, generateUUID } from './sqlite';
import {
  Category,
  SmsSuggestion,
  SmsSuggestionStatus,
  Transaction,
  TransactionType,
} from './types';
import { filterCategoriesByType, getDefaultCategory, listCategoriesRaw } from './categories';
import { getAccount } from './accounts';
import { createTransaction, deleteTransaction } from './transactions';
import { scoreSmsCategory } from './predictions';
import {
  linkSmsCorrectionTransaction,
  upsertSmsCategoryCorrection,
} from './prediction-telemetry';
import { getCurrentDateString, getCurrentTimeString } from '@/utils/datetime';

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

interface PendingSmsRow extends Omit<
  SmsSuggestion,
  | 'amount'
  | 'sms_date_ms'
  | 'original_amount'
  | 'remaining_balance'
  | 'latitude'
  | 'longitude'
  | 'duplicate_txn_amount'
> {
  amount: number;
  sms_date_ms: number;
  original_amount: number | null;
  remaining_balance: number | null;
  latitude: number | null;
  longitude: number | null;
  duplicate_txn_amount: number | null;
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

export function listMatchableTransactionsForAccount(accountId: string): {
  transactions: MatchableAccountTransaction[];
  alreadyLinkedTxnIds: Set<string>;
} {
  const db = getDatabase();
  const rows = db.getAllSync<{
    id: string;
    type: TransactionType;
    account_id: string;
    to_account_id: string | null;
    amount: number;
    date: string;
    time: string | null;
    timestamp_unix: number;
    payee: string | null;
  }>(
    `SELECT id, type, account_id, to_account_id, converted_amount as amount, date, time, timestamp_unix, payee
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
    const isInflow =
      r.type === 'income' || (r.type === 'transfer' && String(r.to_account_id) === accountId);
    return {
      id: String(r.id),
      type: r.type,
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

  db.runSync('UPDATE transactions SET payee = ?, updated_at = ? WHERE id = ?;', [
    clean,
    new Date().toISOString(),
    transactionId,
  ]);
  return true;
}

export function listPendingSmsSuggestions(accountId?: string): SmsSuggestion[] {
  const db = getDatabase();
  const params: SQLiteBindValue[] = [];
  let extraWhere = '';
  if (accountId) {
    extraWhere = ' AND s.account_id = ?';
    params.push(accountId);
  }
  const rows = db.getAllSync<PendingSmsRow>(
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

export interface SmsSuggestionStatusInfo {
  id: string;
  status: SmsSuggestionStatus;
  transaction_id: string | null;
  latitude: number | null;
  longitude: number | null;
  location_name: string | null;
}

export function getAccountSmsStatusMap(accountId: string): Map<string, SmsSuggestionStatusInfo> {
  const db = getDatabase();
  const rows = db.getAllSync<{
    id: string;
    sms_id: string;
    status: SmsSuggestionStatus;
    transaction_id: string | null;
    latitude: number | null;
    longitude: number | null;
    location_name: string | null;
  }>(
    'SELECT id, sms_id, status, transaction_id, latitude, longitude, location_name FROM sms_suggestions WHERE account_id = ?;',
    [accountId]
  );
  const map = new Map<string, SmsSuggestionStatusInfo>();
  for (const r of rows) {
    map.set(String(r.sms_id), {
      id: String(r.id),
      status: r.status,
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

export interface SmsCategoryGuessContext {
  date?: string;
  time?: string;
  smsDateMs?: number;
  latitude?: number | null;
  longitude?: number | null;
}

export function guessCategoryForSms(
  accountId: string,
  type: TransactionType,
  amount: number,
  merchant: string | null,
  kind: string,
  cachedCategories?: Category[],
  context?: SmsCategoryGuessContext
): string | null {
  if (type === 'transfer') return null;
  const allCats = cachedCategories ?? listCategoriesRaw(false);
  const validCats = filterCategoriesByType(allCats, type);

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

  // Resolve keyword / bank event-kind prior for SMS scoring pipeline
  let keywordCategoryId: string | null = null;
  if (type === 'income') {
    if (kind === 'interest_income') {
      keywordCategoryId = findByNames(['interest & yield', 'investments & dividends'])?.id ?? null;
    } else if (kind === 'refund') {
      keywordCategoryId = findByNames(['refunds & reimbursements', 'other income'])?.id ?? null;
    }
  } else if (merchant) {
    for (const rule of KEYWORD_RULES) {
      if (rule.pattern.test(merchant)) {
        keywordCategoryId = findByNames(rule.targets)?.id ?? null;
        if (keywordCategoryId) break;
      }
    }
  }

  const scored = scoreSmsCategory({
    accountId,
    type,
    amount,
    merchant,
    kind,
    dateYmd: context?.date || getCurrentDateString(),
    timeStr: context?.time || getCurrentTimeString(),
    smsEpochSec: context?.smsDateMs
      ? Math.floor(context.smsDateMs / 1000)
      : Math.floor(Date.now() / 1000),
    latitude: context?.latitude ?? null,
    longitude: context?.longitude ?? null,
    categories: allCats,
    keywordCategoryId,
  });

  if (scored.categoryId) {
    return scored.categoryId;
  }

  // Fallback to default category for type
  return getDefaultCategory(type)?.id || validCats[0]?.id || null;
}

export interface UpsertSmsSuggestionInput {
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
  predictedCategoryId?: string | null;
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
}

/**
 * Inserts a new SMS suggestion if `(account_id, sms_id)` does not already exist.
 * Returns the inserted row ID, or `null` if the row already existed.
 */
export function upsertSmsSuggestion(data: UpsertSmsSuggestionInput): string | null {
  const db = getDatabase();
  const now = new Date().toISOString();
  const id = generateUUID();
  const status: SmsSuggestionStatus = data.status || 'pending';

  const result = db.runSync(
    `INSERT OR IGNORE INTO sms_suggestions (
      id, sms_id, account_id, sender_address, sms_date_ms, date, time,
      type, amount, currency, original_amount, original_currency,
      merchant, merchant_raw, category_id, predicted_category_id, remaining_balance, balance_currency,
      note, raw_body, rule_id, status, transaction_id, duplicate_of_txn_id,
      location_name, latitude, longitude, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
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
      data.predictedCategoryId ?? data.categoryId ?? null,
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
  return result.changes > 0 ? id : null;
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
  db.withTransactionSync(() => {
    const row = db.getFirstSync<{
      id: string;
      merchant: string | null;
      duplicate_of_txn_id: string | null;
    }>('SELECT id, merchant, duplicate_of_txn_id FROM sms_suggestions WHERE id = ?;', [
      suggestionId,
    ]);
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
  });
}

export function markSmsReversed(
  accountId: string,
  smsId: string,
  senderAddress: string,
  smsDateMs: number,
  rawBody: string
): void {
  const db = getDatabase();
  db.withTransactionSync(() => {
    const existing = db.getFirstSync<{ id: string; status: string; transaction_id: string | null }>(
      'SELECT id, status, transaction_id FROM sms_suggestions WHERE account_id = ? AND sms_id = ?;',
      [accountId, smsId]
    );
    const now = new Date().toISOString();

    if (existing) {
      if (existing.status === 'accepted' && existing.transaction_id) {
        deleteTransaction(existing.transaction_id);
      }
      db.runSync("UPDATE sms_suggestions SET status = 'reversed', updated_at = ? WHERE id = ?;", [
        now,
        existing.id,
      ]);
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
  });
}

export function updateSmsSuggestionCategory(id: string, categoryId: string): void {
  const db = getDatabase();
  db.withTransactionSync(() => {
    const existing = db.getFirstSync<{
      account_id: string;
      type: TransactionType;
      amount: number;
      merchant: string | null;
      category_id: string | null;
      predicted_category_id: string | null;
      latitude: number | null;
    }>(
      'SELECT account_id, type, amount, merchant, category_id, predicted_category_id, latitude FROM sms_suggestions WHERE id = ?;',
      [id]
    );

    db.runSync(
      'UPDATE sms_suggestions SET category_id = ?, predicted_category_id = COALESCE(predicted_category_id, category_id), updated_at = ? WHERE id = ?;',
      [categoryId, new Date().toISOString(), id]
    );

    if (existing) {
      const originalPredicted = existing.predicted_category_id ?? existing.category_id;
      upsertSmsCategoryCorrection({
        smsSuggestionId: id,
        predictedCategoryId: originalPredicted,
        correctedCategoryId: categoryId,
        context: {
          accountId: existing.account_id,
          type: existing.type,
          amount: Number(existing.amount),
          merchant: existing.merchant,
          hasLocation: existing.latitude != null,
        },
      });
    }
  });
}

export function acceptSmsSuggestion(id: string): Transaction {
  const db = getDatabase();
  let txn!: Transaction;

  db.withTransactionSync(() => {
    const row = db.getFirstSync<{
      id: string;
      status: SmsSuggestionStatus;
      account_id: string;
      type: TransactionType;
      amount: number;
      currency: string;
      original_amount: number | null;
      original_currency: string | null;
      category_id: string | null;
      date: string;
      time: string;
      merchant: string | null;
      note: string | null;
      location_name: string | null;
      latitude: number | null;
      longitude: number | null;
    }>('SELECT * FROM sms_suggestions WHERE id = ?;', [id]);

    if (!row) {
      throw new Error('Suggestion not found.');
    }
    if (row.status !== 'pending') {
      throw new Error('This SMS suggestion has already been processed.');
    }

    const hasForeignOriginal =
      row.type !== 'transfer' &&
      row.original_amount != null &&
      Number(row.original_amount) > 0 &&
      Boolean(row.original_currency) &&
      row.original_currency!.toUpperCase() !== row.currency.toUpperCase();

    txn = createTransaction({
      accountId: row.account_id,
      type: row.type,
      amount: hasForeignOriginal ? Number(row.original_amount) : Number(row.amount),
      currency: hasForeignOriginal ? row.original_currency!.toUpperCase() : row.currency,
      convertedAmount: hasForeignOriginal ? Number(row.amount) : undefined,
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
    linkSmsCorrectionTransaction(id, txn.id);
  });

  return txn;
}

export function dismissSmsSuggestion(id: string): void {
  const db = getDatabase();
  db.runSync("UPDATE sms_suggestions SET status = 'dismissed', updated_at = ? WHERE id = ?;", [
    new Date().toISOString(),
    id,
  ]);
}

export function restoreSmsSuggestionPending(id: string): void {
  const db = getDatabase();
  db.runSync(
    "UPDATE sms_suggestions SET status = 'pending', updated_at = ? WHERE id = ? AND status = 'dismissed';",
    [new Date().toISOString(), id]
  );
}

export function restoreDismissedSmsSuggestions(ids: string[]): void {
  if (ids.length === 0) return;
  const db = getDatabase();
  const now = new Date().toISOString();
  const placeholders = ids.map(() => '?').join(', ');
  db.runSync(
    `UPDATE sms_suggestions SET status = 'pending', updated_at = ? WHERE status = 'dismissed' AND id IN (${placeholders});`,
    [now, ...ids]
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
