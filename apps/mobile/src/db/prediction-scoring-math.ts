import type { Account, Category, PredictionCorrection, TransactionType } from './types';
import { isIncomeCategory } from './category-tree';
import { MIN_LOCATION_GUESS_MATCHES } from './predictions-math';
import {
  clusterNearbyHistory,
  computeTopAmountPills,
  detectDueRecurringPatterns,
  detectPaydayDays,
  extractCalendarFeatures,
  merchantTokenOverlap,
  recencyWeight,
  type AmountPill,
  type CalendarFeatures,
  type ExplicitRecurringRuleInput,
  type RecurringPatternMatch,
  type ScoringHistoryTxn,
} from './prediction-features';

import {
  DEFAULT_MANUAL_WEIGHTS,
  DEFAULT_SMS_CATEGORY_WEIGHTS,
  type ManualWeightSet,
  type SmsCategoryWeightSet,
} from './prediction-weights-math';

export const MANUAL_WEIGHTS = DEFAULT_MANUAL_WEIGHTS;
export const SMS_CATEGORY_WEIGHTS = DEFAULT_SMS_CATEGORY_WEIGHTS;

export type SignalVector = Record<string, number>;

export interface ManualSignalVectors {
  account: Record<string, SignalVector>;
  type: Record<string, SignalVector>;
  category: Record<string, SignalVector>;
}

export interface ManualPredictionInput {
  accounts: Account[];
  categories: Category[];
  history: ScoringHistoryTxn[];
  explicitRecurring: ExplicitRecurringRuleInput[];
  corrections: PredictionCorrection[];
  nowDateYmd: string;
  nowTimeStr: string;
  nowEpochSec: number;
  latitude: number | null;
  longitude: number | null;
  locationGuessEnabled: boolean;
  lockedAccountId?: string | null;
  lockedType?: TransactionType | null;
  typedAmount?: number | null;
  typedPayee?: string | null;
  weights?: ManualWeightSet;
  accountRecencyScale?: Record<string, number>;
  accountBias?: Record<string, number>;
}

export interface ManualPredictionResult {
  accountId: string | null;
  type: TransactionType;
  categoryId: string | null;
  hint: string | null;
  topAmounts: AmountPill[];
  topCategoryIds: string[];
  calendar: CalendarFeatures;
  dueRecurring: RecurringPatternMatch[];
  nearbyCount: number;
  signalVectors?: ManualSignalVectors;
}

export interface SmsCategoryScoringInput {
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
  history: ScoringHistoryTxn[];
  explicitRecurring: ExplicitRecurringRuleInput[];
  corrections: PredictionCorrection[];
  keywordCategoryId?: string | null;
  weights?: SmsCategoryWeightSet;
}

export interface SmsCategoryScoringResult {
  categoryId: string | null;
  score: number;
  reason: string | null;
  signalVectors?: Record<string, SignalVector>;
}

function filterValidCategoriesForType(
  categories: Category[],
  type: TransactionType
): Category[] {
  if (type === 'transfer') return [];
  const active = categories.filter((c) => !c.archived);
  const byId = new Map(active.map((c) => [c.id, c]));
  return active.filter((c) =>
    type === 'income' ? isIncomeCategory(c, byId) : !isIncomeCategory(c, byId)
  );
}

function normalizeMap(raw: Map<string, number>): Map<string, number> {
  let maxVal = 0;
  for (const v of raw.values()) {
    if (v > maxVal) maxVal = v;
  }
  const out = new Map<string, number>();
  if (maxVal <= 0) return out;
  for (const [k, v] of raw.entries()) {
    out.set(k, v / maxVal);
  }
  return out;
}

function addScore(map: Map<string, number>, key: string, delta: number): void {
  if (delta === 0) return;
  map.set(key, (map.get(key) || 0) + delta);
}

function amountProximityScore(histAmount: number, targetAmount: number): number {
  if (histAmount <= 0 || targetAmount <= 0) return 0;
  if (Math.abs(histAmount - targetAmount) < 0.005) return 1.0;
  const logDiff = Math.abs(Math.log(histAmount / targetAmount));
  if (logDiff <= 0.15) {
    return 0.35 * Math.exp(-logDiff / 0.08);
  }
  return 0;
}

function parseCorrectionContext(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function predictManualTransactionMath(
  input: ManualPredictionInput
): ManualPredictionResult {
  const activeAccounts = input.accounts.filter((a) => !a.archived);
  const activeAccIds = new Set(activeAccounts.map((a) => a.id));
  const paydayDays = detectPaydayDays(input.history);
  const nowCal = extractCalendarFeatures(input.nowDateYmd, input.nowTimeStr, paydayDays);

  const rawNearby = input.locationGuessEnabled
    ? clusterNearbyHistory(input.history, input.latitude, input.longitude, 20)
    : [];
  const activeNearby = rawNearby.length >= MIN_LOCATION_GUESS_MATCHES ? rawNearby : [];

  const dueRecurring = detectDueRecurringPatterns(
    input.history,
    input.explicitRecurring,
    nowCal,
    input.nowDateYmd
  );

  const activeWeights = input.weights ?? DEFAULT_MANUAL_WEIGHTS;
  const signalVectors: ManualSignalVectors = {
    account: {},
    type: {},
    category: {},
  };

  // Precompute calendar features per historical txn
  const histWithCal = input.history.map((txn) => ({
    txn,
    w: recencyWeight(txn.timestamp_unix, input.nowEpochSec),
    cal: extractCalendarFeatures(txn.date, txn.time, paydayDays),
  }));

  // -------------------------------------------------------------------------
  // 1. Account Weighted Scoring
  // -------------------------------------------------------------------------
  let resolvedAccountId: string | null =
    input.lockedAccountId && activeAccIds.has(input.lockedAccountId)
      ? input.lockedAccountId
      : null;

  if (!resolvedAccountId && activeAccounts.length > 0) {
    const accRecency = new Map<string, number>();
    const accTime = new Map<string, number>();
    const accCal = new Map<string, number>();
    const accLoc = new Map<string, number>();
    const accRec = new Map<string, number>();
    const accCorr = new Map<string, number>();

    for (const { txn, w, cal } of histWithCal) {
      if (!activeAccIds.has(txn.account_id)) continue;
      const smsScale = txn.is_sms_auto
        ? (input.accountRecencyScale?.[txn.account_id] ?? 1.0)
        : 1.0;
      const scaledW = w * smsScale;
      addScore(accRecency, txn.account_id, scaledW);
      if (cal.timeBucket === nowCal.timeBucket) addScore(accTime, txn.account_id, scaledW * 0.65);
      if (cal.dayOfWeek === nowCal.dayOfWeek) addScore(accTime, txn.account_id, scaledW * 0.35);
      if (cal.isWeekend === nowCal.isWeekend) addScore(accCal, txn.account_id, scaledW * 0.45);
      if (cal.isPaydayWindow === nowCal.isPaydayWindow) {
        addScore(accCal, txn.account_id, scaledW * 0.55);
      }
    }

    for (const n of activeNearby) {
      if (!activeAccIds.has(n.txn.account_id)) continue;
      const w = recencyWeight(n.txn.timestamp_unix, input.nowEpochSec) * n.distWeight;
      addScore(accLoc, n.txn.account_id, w);
    }

    for (const r of dueRecurring) {
      if (!activeAccIds.has(r.accountId)) continue;
      const prev = accRec.get(r.accountId) || 0;
      if (r.confidence > prev) accRec.set(r.accountId, r.confidence);
    }

    for (const corr of input.corrections) {
      if (corr.source !== 'manual_add' || corr.field !== 'account') continue;
      const ctx = parseCorrectionContext(corr.context_json);
      let ctxMatch = 0.3;
      if (ctx.timeBucket === nowCal.timeBucket) ctxMatch += 0.35;
      if (Boolean(ctx.isWeekend) === nowCal.isWeekend) ctxMatch += 0.2;
      if (Boolean(ctx.hasLocation) === (activeNearby.length > 0)) ctxMatch += 0.15;
      const corrTs = Math.floor(Date.parse(corr.created_at) / 1000) || input.nowEpochSec;
      const cw = recencyWeight(corrTs, input.nowEpochSec) * ctxMatch;
      if (corr.corrected_value && activeAccIds.has(corr.corrected_value)) {
        addScore(accCorr, corr.corrected_value, cw);
      }
      if (corr.predicted_value && activeAccIds.has(corr.predicted_value)) {
        addScore(accCorr, corr.predicted_value, -cw * 0.6);
      }
    }

    const nRecency = normalizeMap(accRecency);
    const nTime = normalizeMap(accTime);
    const nCal = normalizeMap(accCal);
    const nLoc = normalizeMap(accLoc);

    let bestAccId: string | null = null;
    let bestAccScore = -1;
    const W = activeWeights.account;

    for (const acc of activeAccounts) {
      const fRecency = nRecency.get(acc.id) || 0;
      const fLoc = nLoc.get(acc.id) || 0;
      const fTime = nTime.get(acc.id) || 0;
      const fCal = nCal.get(acc.id) || 0;
      const fRec = accRec.get(acc.id) || 0;
      signalVectors.account[acc.id] = {
        recency: fRecency,
        location: fLoc,
        time: fTime,
        calendar: fCal,
        recurring: fRec,
      };
      const corrBonus = Math.max(-0.9, Math.min(0.9, (accCorr.get(acc.id) || 0) * 0.55));
      const biasBonus = input.accountBias?.[acc.id] ?? 0;
      const score =
        W.recency * fRecency +
        W.location * fLoc +
        W.time * fTime +
        W.calendar * fCal +
        W.recurring * fRec +
        corrBonus +
        biasBonus;
      if (score > bestAccScore) {
        bestAccScore = score;
        bestAccId = acc.id;
      }
    }

    resolvedAccountId = bestAccScore > 0 ? bestAccId : activeAccounts[0].id;
  }

  // -------------------------------------------------------------------------
  // 2. Transaction Type Weighted Scoring
  // -------------------------------------------------------------------------
  let resolvedType: TransactionType = input.lockedType || 'expense';

  if (!input.lockedType && resolvedAccountId) {
    const tRecency = new Map<string, number>();
    const tTime = new Map<string, number>();
    const tCal = new Map<string, number>();
    const tLoc = new Map<string, number>();
    const tAmt = new Map<string, number>();
    const tRec = new Map<string, number>();
    const tCorr = new Map<string, number>();

    for (const { txn, w, cal } of histWithCal) {
      if (txn.account_id !== resolvedAccountId) continue;
      if (txn.type !== 'expense' && txn.type !== 'income') continue;
      addScore(tRecency, txn.type, w);
      if (cal.timeBucket === nowCal.timeBucket) addScore(tTime, txn.type, w * 0.65);
      if (cal.dayOfWeek === nowCal.dayOfWeek) addScore(tTime, txn.type, w * 0.35);
      if (cal.isWeekend === nowCal.isWeekend) addScore(tCal, txn.type, w * 0.4);
      if (cal.isPaydayWindow === nowCal.isPaydayWindow) addScore(tCal, txn.type, w * 0.6);
      if (input.typedAmount != null) {
        const prox = amountProximityScore(txn.amount, input.typedAmount);
        if (prox > 0) addScore(tAmt, txn.type, w * prox);
      }
    }

    for (const n of activeNearby) {
      if (n.txn.account_id !== resolvedAccountId) continue;
      if (n.txn.type !== 'expense' && n.txn.type !== 'income') continue;
      addScore(
        tLoc,
        n.txn.type,
        recencyWeight(n.txn.timestamp_unix, input.nowEpochSec) * n.distWeight
      );
    }

    for (const r of dueRecurring) {
      if (r.accountId !== resolvedAccountId) continue;
      if (r.type !== 'expense' && r.type !== 'income') continue;
      const prev = tRec.get(r.type) || 0;
      if (r.confidence > prev) tRec.set(r.type, r.confidence);
    }

    for (const corr of input.corrections) {
      if (corr.source !== 'manual_add' || corr.field !== 'type') continue;
      const ctx = parseCorrectionContext(corr.context_json);
      if (ctx.accountId && ctx.accountId !== resolvedAccountId) continue;
      let ctxMatch = 0.25;
      if (Boolean(ctx.isPaydayWindow) === nowCal.isPaydayWindow) ctxMatch += 0.4;
      if (ctx.timeBucket === nowCal.timeBucket) ctxMatch += 0.35;
      const corrTs = Math.floor(Date.parse(corr.created_at) / 1000) || input.nowEpochSec;
      const cw = recencyWeight(corrTs, input.nowEpochSec) * ctxMatch;
      if (corr.corrected_value === 'expense' || corr.corrected_value === 'income') {
        addScore(tCorr, corr.corrected_value, cw);
      }
      if (corr.predicted_value === 'expense' || corr.predicted_value === 'income') {
        addScore(tCorr, corr.predicted_value, -cw * 0.5);
      }
    }

    const nRecency = normalizeMap(tRecency);
    const nTime = normalizeMap(tTime);
    const nCal = normalizeMap(tCal);
    const nLoc = normalizeMap(tLoc);
    const nAmt = normalizeMap(tAmt);
    const W = activeWeights.type;

    for (const candidateType of ['expense', 'income'] as const) {
      signalVectors.type[candidateType] = {
        recency: nRecency.get(candidateType) || 0,
        location: nLoc.get(candidateType) || 0,
        time: nTime.get(candidateType) || 0,
        calendar: nCal.get(candidateType) || 0,
        recurring: tRec.get(candidateType) || 0,
        amount: nAmt.get(candidateType) || 0,
      };
    }

    const expVec = signalVectors.type.expense;
    const incVec = signalVectors.type.income;

    const expScore =
      W.recency * expVec.recency +
      W.location * expVec.location +
      W.time * expVec.time +
      W.calendar * expVec.calendar +
      W.recurring * expVec.recurring +
      W.amount * expVec.amount +
      Math.max(-0.8, Math.min(0.8, (tCorr.get('expense') || 0) * 0.6));

    const incScore =
      W.recency * incVec.recency +
      W.location * incVec.location +
      W.time * incVec.time +
      W.calendar * incVec.calendar +
      W.recurring * incVec.recurring +
      W.amount * incVec.amount +
      Math.max(-0.8, Math.min(0.8, (tCorr.get('income') || 0) * 0.6));

    resolvedType = incScore > expScore && incScore > 0 ? 'income' : 'expense';
  }

  // -------------------------------------------------------------------------
  // 3. Category Weighted Scoring (strictly filtered by resolvedType)
  // -------------------------------------------------------------------------
  let resolvedCategoryId: string | null = null;
  let hint: string | null = null;
  let topCategoryIds: string[] = [];

  if (resolvedType !== 'transfer') {
    const validCats = filterValidCategoriesForType(input.categories, resolvedType);
    const validIds = new Set(validCats.map((c) => c.id));
    const normTypedPayee = input.typedPayee ? input.typedPayee.trim().toLowerCase() : '';

    const cRecency = new Map<string, number>();
    const cTime = new Map<string, number>();
    const cCal = new Map<string, number>();
    const cLoc = new Map<string, number>();
    const cAmt = new Map<string, number>();
    const cRec = new Map<string, number>();
    const cPayee = new Map<string, number>();
    const cCorr = new Map<string, number>();

    for (const { txn, w, cal } of histWithCal) {
      if (txn.type !== resolvedType || !txn.category_id || !validIds.has(txn.category_id)) continue;
      const accFactor = resolvedAccountId && txn.account_id === resolvedAccountId ? 1.0 : 0.25;
      const effW = w * accFactor;

      addScore(cRecency, txn.category_id, effW);
      if (cal.timeBucket === nowCal.timeBucket) addScore(cTime, txn.category_id, effW * 0.65);
      if (cal.dayOfWeek === nowCal.dayOfWeek) addScore(cTime, txn.category_id, effW * 0.35);
      if (cal.isWeekend === nowCal.isWeekend) addScore(cCal, txn.category_id, effW * 0.45);
      if (cal.isPaydayWindow === nowCal.isPaydayWindow) addScore(cCal, txn.category_id, effW * 0.55);

      if (input.typedAmount != null && (!resolvedAccountId || txn.account_id === resolvedAccountId)) {
        const prox = amountProximityScore(txn.amount, input.typedAmount);
        if (prox > 0) addScore(cAmt, txn.category_id, w * prox);
      }

      if (normTypedPayee) {
        const candidates = [txn.payee, txn.sms_merchant]
          .filter((s): s is string => Boolean(s && s.trim()))
          .map((s) => s.trim().toLowerCase());
        let bestPayeeSim = 0;
        for (const cand of candidates) {
          if (cand === normTypedPayee) {
            bestPayeeSim = 1.0;
            break;
          }
          const ov = merchantTokenOverlap(normTypedPayee, cand);
          if (ov >= 0.5 && ov * 0.7 > bestPayeeSim) {
            bestPayeeSim = ov * 0.7;
          }
        }
        if (bestPayeeSim > 0) {
          addScore(cPayee, txn.category_id, w * bestPayeeSim);
        }
      }
    }

    for (const n of activeNearby) {
      if (n.txn.type !== resolvedType || !n.txn.category_id || !validIds.has(n.txn.category_id)) {
        continue;
      }
      const accFactor = resolvedAccountId && n.txn.account_id === resolvedAccountId ? 1.0 : 0.5;
      const w = recencyWeight(n.txn.timestamp_unix, input.nowEpochSec) * n.distWeight * accFactor;
      addScore(cLoc, n.txn.category_id, w);
    }

    for (const r of dueRecurring) {
      if (r.type !== resolvedType || !r.categoryId || !validIds.has(r.categoryId)) continue;
      if (resolvedAccountId && r.accountId !== resolvedAccountId) continue;
      const prev = cRec.get(r.categoryId) || 0;
      if (r.confidence > prev) cRec.set(r.categoryId, r.confidence);
    }

    // Contextual feedback from BOTH manual_add AND sms_suggestion category corrections
    for (const corr of input.corrections) {
      if (corr.field !== 'category') continue;
      const ctx = parseCorrectionContext(corr.context_json);
      const corrMerch = typeof ctx.merchant === 'string' ? ctx.merchant.trim().toLowerCase() : '';

      let merchSim = 0;
      if (normTypedPayee && corrMerch) {
        merchSim =
          corrMerch === normTypedPayee ? 1.0 : merchantTokenOverlap(normTypedPayee, corrMerch);
        if (merchSim < 0.5) merchSim = 0;
      }

      if (corr.source === 'sms_suggestion') {
        // Cross-apply SMS category corrections when payee matches or exact amount on same account matches
        const sameSmsAmt =
          input.typedAmount != null &&
          resolvedAccountId &&
          ctx.accountId === resolvedAccountId &&
          typeof ctx.amount === 'number' &&
          Math.abs(ctx.amount - input.typedAmount) < 0.01;
        if (merchSim <= 0 && !sameSmsAmt) continue;
        const corrTs = Math.floor(Date.parse(corr.created_at) / 1000) || input.nowEpochSec;
        const cw = recencyWeight(corrTs, input.nowEpochSec) * (merchSim > 0 ? merchSim * 1.1 : 0.6);
        if (corr.corrected_value && validIds.has(corr.corrected_value)) {
          addScore(cCorr, corr.corrected_value, cw);
        }
        if (corr.predicted_value && validIds.has(corr.predicted_value)) {
          addScore(cCorr, corr.predicted_value, -cw * 0.5);
        }
        continue;
      }

      if (corr.source !== 'manual_add') continue;
      if (resolvedAccountId && ctx.accountId && ctx.accountId !== resolvedAccountId && merchSim <= 0) {
        continue;
      }
      const sameBucket = ctx.timeBucket === nowCal.timeBucket;
      const sameAmt =
        input.typedAmount != null &&
        typeof ctx.amount === 'number' &&
        Math.abs(ctx.amount - input.typedAmount) < 0.01;
      const sameLoc = Boolean(ctx.hasLocation) && activeNearby.length > 0;
      if (!sameBucket && !sameAmt && !sameLoc && merchSim <= 0) continue;

      let matchStrength = 0;
      if (merchSim > 0) matchStrength += merchSim * 1.15;
      if (sameAmt) matchStrength += 1.0;
      if (sameLoc) matchStrength += 0.5;
      if (sameBucket) matchStrength += 0.45;
      if (Boolean(ctx.isWeekend) === nowCal.isWeekend) matchStrength += 0.15;

      const corrTs = Math.floor(Date.parse(corr.created_at) / 1000) || input.nowEpochSec;
      const cw = recencyWeight(corrTs, input.nowEpochSec) * Math.min(1.5, matchStrength);
      if (corr.corrected_value && validIds.has(corr.corrected_value)) {
        addScore(cCorr, corr.corrected_value, cw);
      }
      if (corr.predicted_value && validIds.has(corr.predicted_value)) {
        addScore(cCorr, corr.predicted_value, -cw * 0.55);
      }
    }

    const nRecency = normalizeMap(cRecency);
    const nTime = normalizeMap(cTime);
    const nCal = normalizeMap(cCal);
    const nLoc = normalizeMap(cLoc);
    const nAmt = normalizeMap(cAmt);
    const nPayee = normalizeMap(cPayee);
    const W = activeWeights.category;

    const scoredCats = validCats.map((cat) => {
      const fRecency = nRecency.get(cat.id) || 0;
      const fLoc = nLoc.get(cat.id) || 0;
      const fTime = nTime.get(cat.id) || 0;
      const fCal = nCal.get(cat.id) || 0;
      const fRec = cRec.get(cat.id) || 0;
      const fAmt = nAmt.get(cat.id) || 0;
      const fPayee = nPayee.get(cat.id) || 0;
      const fCorr = Math.max(-1, Math.min(1, cCorr.get(cat.id) || 0));

      signalVectors.category[cat.id] = {
        recency: fRecency,
        location: fLoc,
        time: fTime,
        calendar: fCal,
        recurring: fRec,
        amount: fAmt,
        payee: fPayee,
        correction: fCorr,
      };

      const sRecency = W.recency * fRecency;
      const sLoc = W.location * fLoc;
      const sTime = W.time * fTime;
      const sCal = W.calendar * fCal;
      const sRec = W.recurring * fRec;
      const sAmt = W.amount * fAmt;
      const sPayee = W.payee * fPayee;
      const sCorr = Math.max(-1.6, Math.min(1.6, W.correction * fCorr));
      const total = sRecency + sLoc + sTime + sCal + sRec + sAmt + sPayee + sCorr;
      return {
        id: cat.id,
        total,
        parts: { sRecency, sLoc, sTime, sCal, sRec, sAmt, sPayee, sCorr },
      };
    });

    scoredCats.sort((a, b) => b.total - a.total);
    topCategoryIds = scoredCats.filter((c) => c.total > 0).slice(0, 8).map((c) => c.id);

    const best = scoredCats[0];
    if (best && best.total > 0) {
      resolvedCategoryId = best.id;
      const p = best.parts;
      if (p.sPayee >= p.sAmt && p.sPayee >= p.sLoc && p.sPayee > 0.5) {
        hint = 'Matched payee / SMS history';
      } else if (p.sCorr >= p.sAmt && p.sCorr >= p.sLoc && p.sCorr > 0.6) {
        hint = 'Learned from your edits';
      } else if (p.sAmt >= p.sLoc && p.sAmt >= p.sRec && p.sAmt > 0.5) {
        hint = 'Matched amount history';
      } else if (p.sRec >= p.sLoc && p.sRec > 0.5) {
        hint = 'Recurring / bill due';
      } else if (p.sLoc > 0.5) {
        hint = `Nearby cluster (${activeNearby.length})`;
      } else if (nowCal.isPaydayWindow && p.sCal >= p.sTime && p.sCal > 0.2) {
        hint = 'Payday window pattern';
      } else if (p.sTime > 0.25) {
        hint = `${nowCal.timeBucket.charAt(0).toUpperCase() + nowCal.timeBucket.slice(1)} ${nowCal.isWeekend ? 'weekend' : 'weekday'}`;
      } else {
        hint = 'Recent frequency';
      }
    }
  }

  // -------------------------------------------------------------------------
  // 4. Top-N Amount Pills (Recurring -> Location Cluster -> Account/Category)
  // -------------------------------------------------------------------------
  const topAmounts = computeTopAmountPills({
    dueRecurring,
    nearbyCluster: activeNearby,
    history: input.history,
    corrections: input.corrections,
    accountId: resolvedAccountId,
    type: resolvedType,
    categoryId: resolvedCategoryId,
    nowEpochSec: input.nowEpochSec,
    maxPills: 5,
  });

  return {
    accountId: resolvedAccountId,
    type: resolvedType,
    categoryId: resolvedCategoryId,
    hint,
    topAmounts,
    topCategoryIds,
    calendar: nowCal,
    dueRecurring,
    nearbyCount: activeNearby.length,
    signalVectors,
  };
}

/**
 * Dedicated weighted scoring pipeline for pre-picking category on SMS-suggested transactions.
 */
export function scoreSmsCategoryMath(input: SmsCategoryScoringInput): SmsCategoryScoringResult {
  if (input.type === 'transfer') {
    return { categoryId: null, score: 0, reason: null };
  }

  const validCats = filterValidCategoriesForType(input.categories, input.type);
  const validIds = new Set(validCats.map((c) => c.id));
  if (validCats.length === 0) {
    return { categoryId: null, score: 0, reason: null };
  }

  const paydayDays = detectPaydayDays(input.history);
  const smsCal = extractCalendarFeatures(input.dateYmd, input.timeStr, paydayDays);
  const normMerchant = input.merchant ? input.merchant.trim().toLowerCase() : '';

  const rawNearby = clusterNearbyHistory(input.history, input.latitude, input.longitude, 20);
  const activeNearby = rawNearby.length >= MIN_LOCATION_GUESS_MATCHES ? rawNearby : [];

  const dueRecurring = detectDueRecurringPatterns(
    input.history,
    input.explicitRecurring,
    smsCal,
    input.dateYmd
  );

  const sExact = new Map<string, number>();
  const sFuzzy = new Map<string, number>();
  const sCorr = new Map<string, number>();
  const sLoc = new Map<string, number>();
  const sAmt = new Map<string, number>();
  const sRec = new Map<string, number>();
  const sTimeCal = new Map<string, number>();

  for (const txn of input.history) {
    if (txn.type !== input.type || !txn.category_id || !validIds.has(txn.category_id)) continue;
    const w = recencyWeight(txn.timestamp_unix, input.smsEpochSec);
    const merchantCandidates = [txn.payee, txn.sms_merchant]
      .filter((s): s is string => Boolean(s && s.trim()))
      .map((s) => s.trim().toLowerCase());

    if (normMerchant && merchantCandidates.length > 0) {
      if (merchantCandidates.some((cand) => cand === normMerchant)) {
        addScore(sExact, txn.category_id, w);
      } else {
        let maxOverlap = 0;
        for (const cand of merchantCandidates) {
          const ov = merchantTokenOverlap(normMerchant, cand);
          if (ov > maxOverlap) maxOverlap = ov;
        }
        if (maxOverlap >= 0.5) {
          addScore(sFuzzy, txn.category_id, w * maxOverlap);
        }
      }
    }

    if (txn.account_id === input.accountId) {
      const prox = amountProximityScore(txn.amount, input.amount);
      if (prox > 0) addScore(sAmt, txn.category_id, w * prox);

      const tCal = extractCalendarFeatures(txn.date, txn.time, paydayDays);
      let tc = 0;
      if (tCal.timeBucket === smsCal.timeBucket) tc += 0.45;
      if (tCal.dayOfWeek === smsCal.dayOfWeek) tc += 0.25;
      if (tCal.isWeekend === smsCal.isWeekend) tc += 0.15;
      if (tCal.isPaydayWindow === smsCal.isPaydayWindow) tc += 0.15;
      if (tc > 0) addScore(sTimeCal, txn.category_id, w * tc);
    }
  }

  for (const n of activeNearby) {
    if (n.txn.type !== input.type || !n.txn.category_id || !validIds.has(n.txn.category_id)) {
      continue;
    }
    const w = recencyWeight(n.txn.timestamp_unix, input.smsEpochSec) * n.distWeight;
    addScore(sLoc, n.txn.category_id, w);
  }

  for (const r of dueRecurring) {
    if (r.type !== input.type || !r.categoryId || !validIds.has(r.categoryId)) continue;
    if (r.accountId !== input.accountId) continue;
    const amtMatch = amountProximityScore(r.amount, input.amount) >= 0.5;
    const merchMatch =
      normMerchant && r.payee
        ? r.payee.trim().toLowerCase() === normMerchant ||
          merchantTokenOverlap(normMerchant, r.payee) >= 0.5
        : false;
    if (amtMatch || merchMatch) {
      const prev = sRec.get(r.categoryId) || 0;
      if (r.confidence > prev) sRec.set(r.categoryId, r.confidence);
    }
  }

  // Learn directly from past SMS & manual category corrections for the same or similar merchant
  if (normMerchant) {
    for (const corr of input.corrections) {
      if (corr.field !== 'category') continue;
      if (corr.source !== 'sms_suggestion' && corr.source !== 'manual_add') continue;
      const ctx = parseCorrectionContext(corr.context_json);
      const corrMerch = typeof ctx.merchant === 'string' ? ctx.merchant.trim().toLowerCase() : '';
      if (!corrMerch) continue;
      const sim =
        corrMerch === normMerchant ? 1.0 : merchantTokenOverlap(normMerchant, corrMerch);
      if (sim < 0.5) continue;
      const sourceWeight = corr.source === 'sms_suggestion' ? 1.0 : 0.8;
      const corrTs = Math.floor(Date.parse(corr.created_at) / 1000) || input.smsEpochSec;
      const cw = recencyWeight(corrTs, input.smsEpochSec) * sim * sourceWeight;
      if (corr.corrected_value && validIds.has(corr.corrected_value)) {
        addScore(sCorr, corr.corrected_value, cw);
      }
      if (corr.predicted_value && validIds.has(corr.predicted_value)) {
        addScore(sCorr, corr.predicted_value, -cw * 0.5);
      }
    }
  }

  const nExact = normalizeMap(sExact);
  const nFuzzy = normalizeMap(sFuzzy);
  const nLoc = normalizeMap(sLoc);
  const nAmt = normalizeMap(sAmt);
  const nTimeCal = normalizeMap(sTimeCal);
  const W = input.weights ?? DEFAULT_SMS_CATEGORY_WEIGHTS;
  const signalVectors: Record<string, SignalVector> = {};

  let bestId: string | null = null;
  let bestScore = 0;
  let bestReason: string | null = null;

  for (const cat of validCats) {
    const fExact = nExact.get(cat.id) || 0;
    const fFuzzy = nFuzzy.get(cat.id) || 0;
    const fCorr = Math.max(-1, Math.min(1, sCorr.get(cat.id) || 0));
    const fKw = input.keywordCategoryId === cat.id ? 1.0 : 0;
    const fLoc = nLoc.get(cat.id) || 0;
    const fAmt = nAmt.get(cat.id) || 0;
    const fRec = sRec.get(cat.id) || 0;
    const fTc = nTimeCal.get(cat.id) || 0;

    signalVectors[cat.id] = {
      exactPayee: fExact,
      fuzzyMerchant: fFuzzy,
      correctionMemory: fCorr,
      keywordRule: fKw,
      location: fLoc,
      amount: fAmt,
      recurring: fRec,
      timeCalendar: fTc,
    };

    const pExact = W.exactPayee * fExact;
    const pFuzzy = W.fuzzyMerchant * fFuzzy;
    const pCorr = Math.max(-2.0, Math.min(W.correctionMemory, W.correctionMemory * (sCorr.get(cat.id) || 0)));
    const pKw = W.keywordRule * fKw;
    const pLoc = W.location * fLoc;
    const pAmt = W.amount * fAmt;
    const pRec = W.recurring * fRec;
    const pTc = W.timeCalendar * fTc;

    const total = pExact + pFuzzy + pCorr + pKw + pLoc + pAmt + pRec + pTc;
    if (total > bestScore) {
      bestScore = total;
      bestId = cat.id;
      const rankedSignals: Array<[string, number]> = [
        ['payee_history', pExact],
        ['correction_feedback', pCorr],
        ['merchant_tokens', pFuzzy],
        ['recurring_match', pRec],
        ['keyword_rule', pKw],
        ['sms_location', pLoc],
        ['amount_history', pAmt],
        ['time_calendar', pTc],
      ];
      rankedSignals.sort((a, b) => b[1] - a[1]);
      bestReason = rankedSignals[0][1] > 0 ? rankedSignals[0][0] : null;
    }
  }

  return { categoryId: bestId, score: bestScore, reason: bestReason, signalVectors };
}
