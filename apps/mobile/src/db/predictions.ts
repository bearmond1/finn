import { getDatabase } from './sqlite';
import { Account, Category, TransactionType } from './types';
import { boundingBoxForRadius, haversineMeters } from '@/utils/geo';
import { getCurrentDateString, getCurrentTimeString } from '@/utils/datetime';
import {
  getPersonalizedWeightsProfile,
  listRecentPredictionCorrections,
} from './prediction-telemetry';
import {
  predictManualTransactionMath,
  scoreSmsCategoryMath,
  type ManualPredictionResult,
  type SmsCategoryScoringResult,
} from './prediction-scoring-math';
import type {
  AmountPill,
  CalendarFeatures,
  ExplicitRecurringRuleInput,
  RecurringPatternMatch,
  ScoringHistoryTxn,
} from './prediction-features';
import {
  MIN_LOCATION_GUESS_MATCHES,
  pickTypicalId,
  clusterSpendingPlaces,
  type LocationGuess,
  type AccountGuess,
  type AmountGuess,
  type SpendingPlacePin,
  type GeoExpenseCandidate,
} from './predictions-math';

export {
  MIN_LOCATION_GUESS_MATCHES,
  type LocationGuess,
  type AccountGuess,
  type AmountGuess,
  type SpendingPlacePin,
  type AmountPill,
  type CalendarFeatures,
  type RecurringPatternMatch,
  type ManualPredictionResult,
  type SmsCategoryScoringResult,
};

interface NearbyTxnRow {
  account_id: string | null;
  category_id: string | null;
  type: string;
  latitude: number;
  longitude: number;
  timestamp_unix: number | null;
  account_name: string | null;
  account_archived: number | null;
  category_name: string | null;
  category_archived: number | null;
}

export function guessDefaultsFromLocation(
  latitude: number,
  longitude: number,
  radiusMeters = 20
): LocationGuess {
  const db = getDatabase();
  const box = boundingBoxForRadius(latitude, longitude, radiusMeters, 0.0003);

  const rows = db.getAllSync<NearbyTxnRow>(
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
    [box.minLat, box.maxLat, box.minLon, box.maxLon]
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

  if (preferredType === 'expense' || preferredType === 'income') {
    const countRow = db.getFirstSync<{ cnt: number }>(
      `SELECT COUNT(*) as cnt
       FROM transactions
       WHERE is_deleted = 0 AND account_id = ? AND type = ?;`,
      [accountId, preferredType]
    );
    const matchCount = countRow?.cnt ?? 0;
    if (matchCount === 0) {
      return { type: preferredType, categoryId: null, matchCount: 0 };
    }
    const catRow = db.getFirstSync<{ category_id: string }>(
      `SELECT t.category_id
       FROM transactions t
       LEFT JOIN categories c ON t.category_id = c.id
       WHERE t.is_deleted = 0
         AND t.account_id = ?
         AND t.type = ?
         AND t.category_id IS NOT NULL
         AND (c.archived IS NULL OR c.archived = 0)
       GROUP BY t.category_id
       ORDER BY COUNT(*) DESC, MAX(t.timestamp_unix) DESC
       LIMIT 1;`,
      [accountId, preferredType]
    );
    return {
      type: preferredType,
      categoryId: catRow?.category_id ?? null,
      matchCount,
    };
  }

  const totalRow = db.getFirstSync<{ cnt: number }>(
    `SELECT COUNT(*) as cnt
     FROM transactions
     WHERE is_deleted = 0 AND account_id = ? AND type IN ('expense', 'income');`,
    [accountId]
  );
  const matchCount = totalRow?.cnt ?? 0;
  if (matchCount === 0) {
    return { type: null, categoryId: null, matchCount: 0 };
  }

  const typeRow = db.getFirstSync<{ type: TransactionType }>(
    `SELECT type
     FROM transactions
     WHERE is_deleted = 0 AND account_id = ? AND type IN ('expense', 'income')
     GROUP BY type
     ORDER BY COUNT(*) DESC, MAX(timestamp_unix) DESC
     LIMIT 1;`,
    [accountId]
  );
  const guessedType = typeRow?.type ?? null;

  const catRow = guessedType
    ? db.getFirstSync<{ category_id: string }>(
        `SELECT t.category_id
         FROM transactions t
         LEFT JOIN categories c ON t.category_id = c.id
         WHERE t.is_deleted = 0
           AND t.account_id = ?
           AND t.type = ?
           AND t.category_id IS NOT NULL
           AND (c.archived IS NULL OR c.archived = 0)
         GROUP BY t.category_id
         ORDER BY COUNT(*) DESC, MAX(t.timestamp_unix) DESC
         LIMIT 1;`,
        [accountId, guessedType]
      )
    : null;

  return {
    type: guessedType,
    categoryId: catRow?.category_id ?? null,
    matchCount,
  };
}

export function guessCategoryByAmount(
  accountId: string,
  amount: number,
  preferredType?: TransactionType
): AmountGuess {
  const db = getDatabase();

  if (preferredType) {
    const countRow = db.getFirstSync<{ cnt: number }>(
      `SELECT COUNT(*) as cnt
       FROM transactions t
       LEFT JOIN categories c ON t.category_id = c.id
       WHERE t.is_deleted = 0
         AND t.account_id = ?
         AND t.type = ?
         AND ABS(t.amount - ?) < 0.005
         AND t.category_id IS NOT NULL
         AND (c.archived IS NULL OR c.archived = 0);`,
      [accountId, preferredType, amount]
    );
    const matchCount = countRow?.cnt ?? 0;
    if (matchCount === 0) {
      return { type: preferredType, categoryId: null, categoryName: null, matchCount: 0 };
    }
    const best = db.getFirstSync<{ category_id: string; category_name: string | null }>(
      `SELECT t.category_id, c.name as category_name
       FROM transactions t
       LEFT JOIN categories c ON t.category_id = c.id
       WHERE t.is_deleted = 0
         AND t.account_id = ?
         AND t.type = ?
         AND ABS(t.amount - ?) < 0.005
         AND t.category_id IS NOT NULL
         AND (c.archived IS NULL OR c.archived = 0)
       GROUP BY t.category_id
       ORDER BY COUNT(*) DESC, MAX(t.timestamp_unix) DESC
       LIMIT 1;`,
      [accountId, preferredType, amount]
    );
    return {
      type: preferredType,
      categoryId: best?.category_id ?? null,
      categoryName: best?.category_name ?? null,
      matchCount,
    };
  }

  const countRow = db.getFirstSync<{ cnt: number }>(
    `SELECT COUNT(*) as cnt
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
  const matchCount = countRow?.cnt ?? 0;
  if (matchCount === 0) {
    return { type: null, categoryId: null, categoryName: null, matchCount: 0 };
  }

  const typeRow = db.getFirstSync<{ type: TransactionType }>(
    `SELECT t.type
     FROM transactions t
     LEFT JOIN categories c ON t.category_id = c.id
     WHERE t.is_deleted = 0
       AND t.account_id = ?
       AND t.type IN ('expense', 'income')
       AND ABS(t.amount - ?) < 0.005
       AND t.category_id IS NOT NULL
       AND (c.archived IS NULL OR c.archived = 0)
     GROUP BY t.type
     ORDER BY COUNT(*) DESC, MAX(t.timestamp_unix) DESC
     LIMIT 1;`,
    [accountId, amount]
  );
  const guessedType = typeRow?.type ?? null;

  const best = guessedType
    ? db.getFirstSync<{ category_id: string; category_name: string | null }>(
        `SELECT t.category_id, c.name as category_name
         FROM transactions t
         LEFT JOIN categories c ON t.category_id = c.id
         WHERE t.is_deleted = 0
           AND t.account_id = ?
           AND t.type = ?
           AND ABS(t.amount - ?) < 0.005
           AND t.category_id IS NOT NULL
           AND (c.archived IS NULL OR c.archived = 0)
         GROUP BY t.category_id
         ORDER BY COUNT(*) DESC, MAX(t.timestamp_unix) DESC
         LIMIT 1;`,
        [accountId, guessedType, amount]
      )
    : null;

  return {
    type: guessedType,
    categoryId: best?.category_id ?? null,
    categoryName: best?.category_name ?? null,
    matchCount,
  };
}

export function listSpendingPlacesNear(
  latitude: number,
  longitude: number,
  radiusMeters = 3000
): SpendingPlacePin[] {
  const db = getDatabase();
  const box = boundingBoxForRadius(latitude, longitude, radiusMeters + 220, 0.002);

  const rows = db.getAllSync<GeoExpenseCandidate>(
    `SELECT
       t.id,
       t.amount,
       t.currency,
       t.payee,
       t.location_name,
       t.latitude,
       t.longitude,
       t.date,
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
    [box.minLat, box.maxLat, box.minLon, box.maxLon]
  );

  const withinRadius = rows.filter(
    (r) => haversineMeters(latitude, longitude, Number(r.latitude), Number(r.longitude)) <= radiusMeters
  );

  return clusterSpendingPlaces(withinRadius, 25);
}

interface RawHistoryRow {
  id: string;
  account_id: string;
  type: TransactionType;
  eff_amount: number;
  category_id: string | null;
  category_name: string | null;
  date: string;
  time: string | null;
  timestamp_unix: number;
  payee: string | null;
  eff_lat: number | null;
  eff_lon: number | null;
  tags: string | null;
  sms_status: string | null;
  sms_merchant: string | null;
}

interface RawRecurringRow {
  id: string;
  account_id: string;
  type: TransactionType;
  amount: number;
  category_id: string | null;
  payee: string | null;
  frequency: string;
  anchor_date: string;
  next_due_date: string;
  next_override_date: string | null;
  active: number;
}

function loadScoringContext(historyLimit = 500): {
  history: ScoringHistoryTxn[];
  explicitRecurring: ExplicitRecurringRuleInput[];
} {
  const db = getDatabase();
  const rows = db.getAllSync<RawHistoryRow>(
    `SELECT
       t.id,
       t.account_id,
       t.type,
       COALESCE(t.converted_amount, t.amount) as eff_amount,
       t.category_id,
       c.name as category_name,
       t.date,
       t.time,
       t.timestamp_unix,
       t.payee,
       COALESCE(t.latitude, s.latitude) as eff_lat,
       COALESCE(t.longitude, s.longitude) as eff_lon,
       t.tags,
       s.status as sms_status,
       s.merchant as sms_merchant
     FROM transactions t
     LEFT JOIN categories c ON t.category_id = c.id
     LEFT JOIN sms_suggestions s
       ON s.transaction_id = t.id AND s.status IN ('accepted', 'matched_existing')
     WHERE t.is_deleted = 0
     ORDER BY t.timestamp_unix DESC
     LIMIT ?;`,
    [historyLimit]
  );

  const history: ScoringHistoryTxn[] = rows.map((r) => ({
    id: String(r.id),
    account_id: String(r.account_id),
    type: r.type,
    amount: Number(r.eff_amount),
    category_id: r.category_id ? String(r.category_id) : null,
    category_name: r.category_name ? String(r.category_name) : null,
    date: String(r.date),
    time: r.time ? String(r.time) : null,
    timestamp_unix: Number(r.timestamp_unix),
    payee: r.payee ? String(r.payee) : null,
    latitude: r.eff_lat != null ? Number(r.eff_lat) : null,
    longitude: r.eff_lon != null ? Number(r.eff_lon) : null,
    is_sms_auto: r.sms_status === 'accepted' || Boolean(r.tags && r.tags.includes('"sms"')),
    sms_merchant: r.sms_merchant ? String(r.sms_merchant) : null,
  }));

  const recRows = db.getAllSync<RawRecurringRow>(
    `SELECT id, account_id, type, amount, category_id, payee,
            frequency, anchor_date, next_due_date, next_override_date, active
     FROM recurring_transactions
     WHERE active = 1;`
  );

  const explicitRecurring: ExplicitRecurringRuleInput[] = recRows.map((r) => ({
    id: String(r.id),
    account_id: String(r.account_id),
    type: r.type,
    amount: Number(r.amount),
    category_id: r.category_id ? String(r.category_id) : null,
    payee: r.payee ? String(r.payee) : null,
    frequency: String(r.frequency),
    anchor_date: String(r.anchor_date),
    effective_next_date: String(r.next_override_date || r.next_due_date),
    active: Boolean(r.active),
  }));

  return { history, explicitRecurring };
}

function nowHighResMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function predictManualTransaction(opts: {
  accounts: Account[];
  categories: Category[];
  latitude: number | null;
  longitude: number | null;
  locationGuessEnabled: boolean;
  lockedAccountId?: string | null;
  lockedType?: TransactionType | null;
  typedAmount?: number | null;
  typedPayee?: string | null;
  dateYmd?: string;
  timeStr?: string;
}): ManualPredictionResult {
  const t0 = nowHighResMs();
  const { history, explicitRecurring } = loadScoringContext(500);
  const corrections = listRecentPredictionCorrections(300);
  const profile = getPersonalizedWeightsProfile();
  const nowDateYmd = opts.dateYmd || getCurrentDateString();
  const nowTimeStr = opts.timeStr || getCurrentTimeString();
  const nowEpochSec = Math.floor(Date.now() / 1000);

  const res = predictManualTransactionMath({
    accounts: opts.accounts,
    categories: opts.categories,
    history,
    explicitRecurring,
    corrections,
    nowDateYmd,
    nowTimeStr,
    nowEpochSec,
    latitude: opts.latitude,
    longitude: opts.longitude,
    locationGuessEnabled: opts.locationGuessEnabled,
    lockedAccountId: opts.lockedAccountId,
    lockedType: opts.lockedType,
    typedAmount: opts.typedAmount,
    typedPayee: opts.typedPayee,
    weights: profile.manual,
    accountRecencyScale: profile.accountRecencyScale,
    accountBias: profile.accountBias,
  });
  return {
    ...res,
    latencyMs: Math.round(Math.max(0, nowHighResMs() - t0) * 100) / 100,
  };
}

export function scoreSmsCategory(opts: {
  accountId: string;
  type: TransactionType;
  amount: number;
  merchant: string | null;
  kind: string;
  dateYmd: string;
  timeStr: string;
  smsEpochSec: number;
  latitude: number | null;
  longitude: number | null;
  categories: Category[];
  keywordCategoryId?: string | null;
}): SmsCategoryScoringResult {
  const t0 = nowHighResMs();
  const { history, explicitRecurring } = loadScoringContext(600);
  const corrections = listRecentPredictionCorrections(300);
  const profile = getPersonalizedWeightsProfile();

  const res = scoreSmsCategoryMath({
    ...opts,
    history,
    explicitRecurring,
    corrections,
    weights: profile.smsCategory,
  });
  return {
    ...res,
    latencyMs: Math.round(Math.max(0, nowHighResMs() - t0) * 100) / 100,
  };
}
