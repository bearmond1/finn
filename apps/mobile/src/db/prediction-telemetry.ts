import { generateUUID, getDatabase } from './sqlite';
import type {
  PredictionCorrection,
  PredictionCorrectionField,
  PredictionCorrectionSource,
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
    `SELECT id, source, field, predicted_value, corrected_value,
            context_json, transaction_id, sms_suggestion_id, created_at
     FROM prediction_corrections
     ORDER BY created_at DESC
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
    `SELECT source, field, COUNT(*) as cnt
     FROM prediction_corrections
     GROUP BY source, field;`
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
