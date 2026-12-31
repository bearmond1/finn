import { isIncomeCategory } from './category-tree';
import {
  resolveSmsKeywordCategoryId,
  type ScoringHistoryTxn,
} from './prediction-features';
import {
  learnPersonalizedWeights,
  type ConfirmationAccumulator,
  type PersonalizedWeightsProfile,
  type SmsCalibrationSample,
} from './prediction-weights-math';
import { deleteMetaValue, getMetaValue, setMetaValue } from './settings';
import { generateUUID, getDatabase } from './sqlite';
import type {
  Category,
  PredictionCorrection,
  PredictionCorrectionField,
  PredictionCorrectionSource,
  TransactionType,
} from './types';

export interface PredictionCorrectionContext {
  accountId?: string | null;
  type?: string | null;
  amount?: number | null;
  merchant?: string | null;
  timeBucket?: string | null;
  isWeekend?: boolean;
  isPaydayWindow?: boolean;
  hasLocation?: boolean;
  reason?: string | null;
  predSignals?: Record<string, number> | null;
  actualSignals?: Record<string, number> | null;
}

export interface PredictionCorrectionStats {
  total: number;
  bySource: {
    manual_add: number;
    sms_suggestion: number;
  };
  byField: {
    account: number;
    type: number;
    category: number;
    amount: number;
  };
}

const WEIGHTS_META_KEY = 'prediction_weights_v1';
const CONFIRMATIONS_META_KEY = 'prediction_confirmations_v1';
const CACHE_TTL_MS = 30_000;
const CONFIRM_DECAY = 0.985;

let cachedWeightsProfile: PersonalizedWeightsProfile | null = null;
let cachedWeightsAtMs = 0;

export function invalidatePersonalizedWeightsCache(): void {
  cachedWeightsProfile = null;
  cachedWeightsAtMs = 0;
}

function readConfirmations(): ConfirmationAccumulator {
  const raw = getMetaValue(CONFIRMATIONS_META_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<ConfirmationAccumulator>;
      if (parsed && typeof parsed === 'object' && parsed.margins && typeof parsed.margins === 'object') {
        return {
          manualCount: Number(parsed.manualCount || 0),
          smsCount: Number(parsed.smsCount || 0),
          margins: parsed.margins as Record<string, { num: number; den: number }>,
        };
      }
    } catch {
      // ignore malformed JSON
    }
  }
  return { manualCount: 0, smsCount: 0, margins: {} };
}

/**
 * Records a positive confirmation when the user accepts an auto-predicted
 * account, type, manual category, or SMS category without overriding it.
 */
export function recordPredictionConfirmation(opts: {
  head: 'account' | 'type' | 'category' | 'sms';
  chosenSignals?: Record<string, number> | null;
  runnerUpSignals?: Record<string, number> | null;
}): void {
  const acc = readConfirmations();
  if (opts.head === 'sms') {
    acc.smsCount += 1;
  } else {
    acc.manualCount += 1;
  }

  for (const bucket of Object.values(acc.margins)) {
    bucket.num *= CONFIRM_DECAY;
    bucket.den *= CONFIRM_DECAY;
  }

  if (opts.chosenSignals) {
    const keys = new Set([
      ...Object.keys(opts.chosenSignals),
      ...Object.keys(opts.runnerUpSignals || {}),
    ]);
    for (const k of keys) {
      const diff = (opts.chosenSignals[k] || 0) - (opts.runnerUpSignals?.[k] || 0);
      if (Math.abs(diff) < 1e-4) continue;
      const clamped = Math.max(-1, Math.min(1, diff));
      const fullKey = `${opts.head}.${k}`;
      const prev = acc.margins[fullKey] || { num: 0, den: 0 };
      prev.num = Math.round((prev.num + clamped) * 10000) / 10000;
      prev.den = Math.round((prev.den + Math.abs(clamped)) * 10000) / 10000;
      acc.margins[fullKey] = prev;
    }
  }

  setMetaValue(CONFIRMATIONS_META_KEY, JSON.stringify(acc));
  invalidatePersonalizedWeightsCache();
}

export function recordPredictionCorrection(input: {
  source: PredictionCorrectionSource;
  field: PredictionCorrectionField;
  predictedValue: string | null;
  correctedValue: string | null;
  context?: PredictionCorrectionContext;
  transactionId?: string | null;
  smsSuggestionId?: string | null;
}): string | null {
  if (input.predictedValue === input.correctedValue) {
    return null;
  }
  const db = getDatabase();
  const id = generateUUID();
  const now = new Date().toISOString();
  const contextJson = input.context ? JSON.stringify(input.context) : null;

  db.runSync(
    `INSERT INTO prediction_corrections (
       id, source, field, predicted_value, corrected_value,
       context_json, transaction_id, sms_suggestion_id, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      id,
      input.source,
      input.field,
      input.predictedValue ?? null,
      input.correctedValue ?? null,
      contextJson,
      input.transactionId ?? null,
      input.smsSuggestionId ?? null,
      now,
    ]
  );
  invalidatePersonalizedWeightsCache();
  return id;
}

export function upsertSmsCategoryCorrection(input: {
  smsSuggestionId: string;
  predictedCategoryId: string | null;
  correctedCategoryId: string;
  context?: PredictionCorrectionContext;
}): void {
  const db = getDatabase();
  const existing = db.getFirstSync<{ id: string }>(
    `SELECT id FROM prediction_corrections
     WHERE sms_suggestion_id = ? AND source = 'sms_suggestion' AND field = 'category'
     LIMIT 1;`,
    [input.smsSuggestionId]
  );

  // If user switched category back to the originally auto-suggested value, clear correction
  if (input.predictedCategoryId && input.correctedCategoryId === input.predictedCategoryId) {
    if (existing) {
      db.runSync('DELETE FROM prediction_corrections WHERE id = ?;', [existing.id]);
      invalidatePersonalizedWeightsCache();
    }
    return;
  }

  const now = new Date().toISOString();
  const contextJson = input.context ? JSON.stringify(input.context) : null;

  if (existing) {
    db.runSync(
      `UPDATE prediction_corrections
       SET corrected_value = ?, context_json = COALESCE(?, context_json), created_at = ?
       WHERE id = ?;`,
      [input.correctedCategoryId, contextJson, now, existing.id]
    );
    invalidatePersonalizedWeightsCache();
    return;
  }

  recordPredictionCorrection({
    source: 'sms_suggestion',
    field: 'category',
    predictedValue: input.predictedCategoryId,
    correctedValue: input.correctedCategoryId,
    context: input.context,
    smsSuggestionId: input.smsSuggestionId,
  });
}

export function linkSmsCorrectionTransaction(smsSuggestionId: string, transactionId: string): void {
  const db = getDatabase();
  db.runSync(
    `UPDATE prediction_corrections
     SET transaction_id = ?
     WHERE sms_suggestion_id = ? AND transaction_id IS NULL;`,
    [transactionId, smsSuggestionId]
  );
}

export function listRecentPredictionCorrections(limit = 300): PredictionCorrection[] {
  const db = getDatabase();
  return db.getAllSync<PredictionCorrection>(
    `SELECT pc.id, pc.source, pc.field, pc.predicted_value, pc.corrected_value,
            pc.context_json, pc.transaction_id, pc.sms_suggestion_id, pc.created_at
     FROM prediction_corrections pc
     LEFT JOIN transactions t ON pc.transaction_id = t.id
     WHERE pc.transaction_id IS NULL OR t.is_deleted = 0
     ORDER BY pc.created_at DESC
     LIMIT ?;`,
    [limit]
  );
}

export function getPredictionCorrectionStats(): PredictionCorrectionStats {
  const db = getDatabase();
  const rows = db.getAllSync<{
    source: PredictionCorrectionSource;
    field: PredictionCorrectionField;
    cnt: number;
  }>(
    `SELECT pc.source, pc.field, COUNT(*) as cnt
     FROM prediction_corrections pc
     LEFT JOIN transactions t ON pc.transaction_id = t.id
     WHERE pc.transaction_id IS NULL OR t.is_deleted = 0
     GROUP BY pc.source, pc.field;`
  );

  const stats: PredictionCorrectionStats = {
    total: 0,
    bySource: { manual_add: 0, sms_suggestion: 0 },
    byField: { account: 0, type: 0, category: 0, amount: 0 },
  };

  for (const r of rows) {
    const n = Number(r.cnt || 0);
    stats.total += n;
    if (r.source === 'manual_add' || r.source === 'sms_suggestion') {
      stats.bySource[r.source] += n;
    }
    if (
      r.field === 'account' ||
      r.field === 'type' ||
      r.field === 'category' ||
      r.field === 'amount'
    ) {
      stats.byField[r.field] += n;
    }
  }
  return stats;
}

export function getPersonalizedWeightsProfile(forceRecompute = false): PersonalizedWeightsProfile {
  const nowMs = Date.now();
  if (!forceRecompute && cachedWeightsProfile && nowMs - cachedWeightsAtMs < CACHE_TTL_MS) {
    return cachedWeightsProfile;
  }

  const db = getDatabase();
  const corrections = listRecentPredictionCorrections(300);
  const confirmations = readConfirmations();

  const activeAccRows = db.getAllSync<{ id: string }>(
    'SELECT id FROM accounts WHERE archived = 0;'
  );
  const activeAccountIds = activeAccRows.map((a) => String(a.id));

  const catRows = db.getAllSync<{
    id: string;
    name: string;
    parent_id: string | null;
    kind: string | null;
    archived: number;
  }>('SELECT id, name, parent_id, kind, archived FROM categories WHERE archived = 0;');
  const activeCats: Category[] = catRows.map((c) => ({
    id: String(c.id),
    name: String(c.name),
    parent_id: c.parent_id ? String(c.parent_id) : null,
    kind: c.kind === 'income' || c.kind === 'expense' ? c.kind : null,
    is_system: false,
    archived: false,
  }));
  const catById = new Map(activeCats.map((c) => [c.id, c]));
  const expenseCats = activeCats.filter((c) => !isIncomeCategory(c, catById));
  const incomeCats = activeCats.filter((c) => isIncomeCategory(c, catById));

  const histRows = db.getAllSync<{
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
  }>(
    `SELECT
       t.id,
       t.account_id,
       t.type,
       COALESCE(t.converted_amount, t.amount) AS eff_amount,
       t.category_id,
       c.name AS category_name,
       t.date,
       t.time,
       t.timestamp_unix,
       t.payee,
       COALESCE(t.latitude, s.latitude) AS eff_lat,
       COALESCE(t.longitude, s.longitude) AS eff_lon,
       t.tags,
       s.status AS sms_status,
       s.merchant AS sms_merchant
     FROM transactions t
     LEFT JOIN categories c ON t.category_id = c.id
     LEFT JOIN sms_suggestions s
       ON s.transaction_id = t.id AND s.status IN ('accepted', 'matched_existing')
     WHERE t.is_deleted = 0
     ORDER BY t.timestamp_unix DESC
     LIMIT 500;`
  );

  const history: ScoringHistoryTxn[] = histRows.map((r) => ({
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

  const smsRows = db.getAllSync<{
    id: string;
    account_id: string;
    type: TransactionType;
    amount: number;
    merchant: string | null;
    rule_id: string;
    status: 'accepted' | 'matched_existing';
    final_category_id: string | null;
    predicted_category_id: string | null;
    sms_date_ms: number;
    latitude: number | null;
  }>(
    `SELECT
       s.id,
       s.account_id,
       s.type,
       s.amount,
       s.merchant,
       s.rule_id,
       s.status,
       COALESCE(t.category_id, s.category_id) AS final_category_id,
       s.predicted_category_id,
       s.sms_date_ms,
       s.latitude
     FROM sms_suggestions s
     LEFT JOIN transactions t ON s.transaction_id = t.id AND t.is_deleted = 0
     WHERE s.status IN ('accepted', 'matched_existing')
     ORDER BY s.sms_date_ms DESC
     LIMIT 400;`
  );

  const smsHistory: SmsCalibrationSample[] = smsRows.map((s) => {
    const validForType = s.type === 'income' ? incomeCats : s.type === 'expense' ? expenseCats : [];
    const ruleLower = String(s.rule_id || '').toLowerCase();
    const inferredKind = ruleLower.includes('interest')
      ? 'interest_income'
      : ruleLower.includes('refund')
        ? 'refund'
        : 'card_payment';
    return {
      id: String(s.id),
      accountId: String(s.account_id),
      type: s.type,
      amount: Number(s.amount),
      merchant: s.merchant ? String(s.merchant) : null,
      ruleId: String(s.rule_id),
      status: s.status,
      categoryId: s.final_category_id ? String(s.final_category_id) : null,
      predictedCategoryId: s.predicted_category_id ? String(s.predicted_category_id) : null,
      keywordCategoryId: resolveSmsKeywordCategoryId(s.type, inferredKind, s.merchant, validForType),
      smsEpochSec: Math.floor(Number(s.sms_date_ms || nowMs) / 1000),
      hasLocation: s.latitude != null,
    };
  });

  const profile = learnPersonalizedWeights({
    corrections,
    history,
    smsHistory,
    confirmations,
    activeAccountIds,
    nowEpochSec: Math.floor(nowMs / 1000),
    nowIso: new Date(nowMs).toISOString(),
  });

  cachedWeightsProfile = profile;
  cachedWeightsAtMs = nowMs;
  try {
    setMetaValue(WEIGHTS_META_KEY, JSON.stringify(profile));
  } catch {
    // non-fatal cache persist failure
  }
  return profile;
}

export function resetPersonalizedWeights(): PersonalizedWeightsProfile {
  const db = getDatabase();
  db.withTransactionSync(() => {
    db.execSync('DELETE FROM prediction_corrections;');
    deleteMetaValue(CONFIRMATIONS_META_KEY);
    deleteMetaValue(WEIGHTS_META_KEY);
  });
  invalidatePersonalizedWeightsCache();
  return getPersonalizedWeightsProfile(true);
}
