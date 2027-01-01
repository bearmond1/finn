import type { PredictionCorrection, TransactionType } from './types';
import {
  COARSE_LOCATION_RADIUS_METERS,
  clusterNearbyHistory,
  extractCalendarFeatures,
  detectPaydayDays,
  recencyWeight,
  type ScoringHistoryTxn,
} from './prediction-features';

export interface ManualWeightSet {
  account: {
    recency: number;
    location: number;
    coarseLocation: number;
    time: number;
    calendar: number;
    recurring: number;
    sequence: number;
  };
  type: {
    recency: number;
    location: number;
    coarseLocation: number;
    time: number;
    calendar: number;
    recurring: number;
    amount: number;
  };
  category: {
    recency: number;
    location: number;
    coarseLocation: number;
    time: number;
    calendar: number;
    recurring: number;
    amount: number;
    amountMagnitude: number;
    payee: number;
    sequence: number;
    correction: number;
  };
}

export interface SmsCategoryWeightSet {
  exactPayee: number;
  fuzzyMerchant: number;
  correctionMemory: number;
  keywordRule: number;
  location: number;
  coarseLocation: number;
  amount: number;
  amountMagnitude: number;
  recurring: number;
  sequence: number;
  timeCalendar: number;
}

export const DEFAULT_MANUAL_WEIGHTS: ManualWeightSet = {
  account: {
    recency: 1.0,
    location: 2.4,
    coarseLocation: 1.1,
    time: 0.6,
    calendar: 0.45,
    recurring: 2.2,
    sequence: 1.15,
  },
  type: {
    recency: 1.0,
    location: 2.0,
    coarseLocation: 0.9,
    time: 0.5,
    calendar: 0.7,
    recurring: 2.2,
    amount: 2.6,
  },
  category: {
    recency: 1.0,
    location: 2.6,
    coarseLocation: 1.25,
    time: 0.9,
    calendar: 0.6,
    recurring: 2.5,
    amount: 3.2,
    amountMagnitude: 1.15,
    payee: 2.8,
    sequence: 1.2,
    correction: 0.9,
  },
};

export const DEFAULT_SMS_CATEGORY_WEIGHTS: SmsCategoryWeightSet = {
  exactPayee: 4.0,
  fuzzyMerchant: 2.2,
  correctionMemory: 3.6,
  keywordRule: 2.0,
  location: 1.8,
  coarseLocation: 0.95,
  amount: 1.6,
  amountMagnitude: 0.85,
  recurring: 2.2,
  sequence: 0.8,
  timeCalendar: 0.7,
};

export interface SmsCalibrationSample {
  id: string;
  accountId: string;
  type: TransactionType;
  amount: number;
  merchant: string | null;
  ruleId: string;
  status: 'accepted' | 'matched_existing';
  categoryId: string | null; // final accepted or linked transaction category
  predictedCategoryId: string | null;
  keywordCategoryId: string | null;
  smsEpochSec: number;
  hasLocation: boolean;
}

export interface ConfirmationAccumulator {
  manualCount: number;
  smsCount: number;
  // Decayed advantage sums per head.signal (e.g. "category.location": { num, den })
  margins: Record<string, { num: number; den: number }>;
}

export interface PersonalizedWeightsProfile {
  version: 1;
  updatedAt: string;
  sampleCounts: {
    manualCorrections: number;
    manualConfirmations: number;
    smsCorrections: number;
    smsConfirmations: number;
    smsMatched: number;
  };
  manual: ManualWeightSet;
  smsCategory: SmsCategoryWeightSet;
  accountRecencyScale: Record<string, number>;
  accountBias: Record<string, number>;
  summaryBadges: string[];
}

const MIN_WEIGHT_MULT = 0.35;
const MAX_WEIGHT_MULT = 2.4;
const PRIOR_STRENGTH = 2.4;
const ADAPT_GAIN = 1.3;
const CORRECTION_HALF_LIFE_DAYS = 45;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return 1;
  return Math.max(lo, Math.min(hi, v));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

interface MarginBucket {
  num: number;
  den: number;
}

class MarginTracker {
  private buckets = new Map<string, MarginBucket>();

  add(headSignal: string, delta: number, weight = 1.0): void {
    if (!Number.isFinite(delta) || !Number.isFinite(weight) || weight <= 0 || Math.abs(delta) < 1e-4) {
      return;
    }
    const clampedDelta = clamp(delta, -1, 1);
    const cur = this.buckets.get(headSignal) || { num: 0, den: 0 };
    cur.num += weight * clampedDelta;
    cur.den += weight * Math.abs(clampedDelta);
    this.buckets.set(headSignal, cur);
  }

  addRawBucket(headSignal: string, num: number, den: number): void {
    if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return;
    const cur = this.buckets.get(headSignal) || { num: 0, den: 0 };
    cur.num += num;
    cur.den += den;
    this.buckets.set(headSignal, cur);
  }

  multiplier(headSignal: string, empiricalPriorMult = 1.0): number {
    const cur = this.buckets.get(headSignal);
    const posteriorMargin = cur ? cur.num / (PRIOR_STRENGTH + cur.den) : 0;
    const learnedMult = Math.exp(ADAPT_GAIN * posteriorMargin);
    return round3(clamp(learnedMult * empiricalPriorMult, MIN_WEIGHT_MULT, MAX_WEIGHT_MULT));
  }
}

function parseJsonObj(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const p = JSON.parse(raw);
    return p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function asSignalMap(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== 'object') return null;
  const out: Record<string, number> = {};
  let count = 0;
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      out[k] = val;
      count += 1;
    }
  }
  return count > 0 ? out : null;
}

function inferLegacyManualReasonKey(
  field: string,
  reason: string | null,
  hasLocation: boolean
): string | null {
  const r = (reason || '').toLowerCase();
  if (r.includes('area') || r.includes('district')) return `${field}.coarseLocation`;
  if (r.includes('nearby') || r.includes('location')) return `${field}.location`;
  if (r.includes('magnitude') || r.includes('range')) return `${field}.amountMagnitude`;
  if (r.includes('amount')) return `${field}.amount`;
  if (r.includes('sequence') || r.includes('session')) return `${field}.sequence`;
  if (r.includes('recurring') || r.includes('bill')) return `${field}.recurring`;
  if (r.includes('payday')) return `${field}.calendar`;
  if (
    r.includes('morning') ||
    r.includes('midday') ||
    r.includes('afternoon') ||
    r.includes('evening') ||
    r.includes('night') ||
    r.includes('weekend') ||
    r.includes('weekday')
  ) {
    return `${field}.time`;
  }
  if (r.includes('payee') || r.includes('merchant')) return `${field}.payee`;
  if (r.includes('recent') || r.includes('frequency')) return `${field}.recency`;
  if (hasLocation && field === 'account') return 'account.location';
  return null;
}

function inferLegacySmsReasonKey(reason: string | null): string | null {
  const r = (reason || '').toLowerCase();
  if (r === 'payee_history') return 'sms.exactPayee';
  if (r === 'merchant_tokens') return 'sms.fuzzyMerchant';
  if (r === 'correction_feedback') return 'sms.correctionMemory';
  if (r === 'keyword_rule') return 'sms.keywordRule';
  if (r === 'sms_location') return 'sms.location';
  if (r === 'amount_history') return 'sms.amount';
  if (r === 'recurring_match') return 'sms.recurring';
  if (r === 'time_calendar') return 'sms.timeCalendar';
  return null;
}

/**
 * Measures empirical user-specific feature purity from combined transaction + SMS history
 * (nudges multipliers within `[0.82, 1.28]` based on how consistent this user's habits are).
 */
function computeEmpiricalPriors(
  history: ScoringHistoryTxn[],
  smsHistory: SmsCalibrationSample[]
): Record<string, number> {
  const priors: Record<string, number> = {};
  const categorized = history.filter((t) => t.type === 'expense' && Boolean(t.category_id));
  if (categorized.length < 8) return priors;

  // Baseline random category agreement probability (Herfindahl index)
  const catCounts = new Map<string, number>();
  for (const t of categorized) {
    catCounts.set(t.category_id!, (catCounts.get(t.category_id!) || 0) + 1);
  }
  let baselinePurity = 0;
  for (const cnt of catCounts.values()) {
    const p = cnt / categorized.length;
    baselinePurity += p * p;
  }
  // If user only ever uses 1 category, purity ratios aren't informative
  if (baselinePurity >= 0.92) return priors;

  const purityToPrior = (observedPurity: number, sampleCount: number): number => {
    const shrink = sampleCount / (sampleCount + 10);
    const lift = (observedPurity - baselinePurity) / Math.max(0.15, 1 - baselinePurity);
    return clamp(1 + shrink * clamp(lift * 0.45, -0.22, 0.32), 0.8, 1.3);
  };

  // 1. GPS fine (25m) & coarse (250m) cluster category purity (includes SMS arrival GPS)
  const geoTxns = categorized.filter((t) => t.latitude != null && t.longitude != null);
  if (geoTxns.length >= 6) {
    let fineHits = 0;
    let finePairs = 0;
    let coarseHits = 0;
    let coarsePairs = 0;
    const sampleGeo = geoTxns.slice(0, 80);
    for (const anchor of sampleGeo) {
      const within250 = clusterNearbyHistory(
        sampleGeo,
        anchor.latitude,
        anchor.longitude,
        COARSE_LOCATION_RADIUS_METERS
      );
      const fine = within250.filter((n) => n.distMeters <= 25);
      const coarse = within250.filter((n) => n.distMeters > 25);
      if (fine.length >= 3) {
        for (const n of fine) {
          if (n.txn.id === anchor.id) continue;
          finePairs += 1;
          if (n.txn.category_id === anchor.category_id) fineHits += 1;
        }
      }
      if (within250.length >= 3 && coarse.length >= 1) {
        for (const n of coarse) {
          if (n.txn.id === anchor.id) continue;
          coarsePairs += 1;
          if (n.txn.category_id === anchor.category_id) coarseHits += 1;
        }
      }
    }
    if (finePairs >= 6) {
      const locPrior = purityToPrior(fineHits / finePairs, finePairs / 2);
      priors['category.location'] = locPrior;
      priors['account.location'] = locPrior;
      priors['sms.location'] = locPrior;
    }
    if (coarsePairs >= 6) {
      const coarsePrior = purityToPrior(coarseHits / coarsePairs, coarsePairs / 2);
      priors['category.coarseLocation'] = coarsePrior;
      priors['account.coarseLocation'] = coarsePrior;
      priors['sms.coarseLocation'] = coarsePrior;
    }
  }

  // 2. Exact/rounded amount -> category purity
  const amtBuckets = new Map<number, Map<string, number>>();
  for (const t of categorized) {
    if (t.amount <= 0) continue;
    const cents = Math.round(t.amount * 100);
    const m = amtBuckets.get(cents) || new Map<string, number>();
    m.set(t.category_id!, (m.get(t.category_id!) || 0) + 1);
    amtBuckets.set(cents, m);
  }
  let repeatedAmtTotal = 0;
  let repeatedAmtDom = 0;
  for (const m of amtBuckets.values()) {
    let tot = 0;
    let maxC = 0;
    for (const c of m.values()) {
      tot += c;
      if (c > maxC) maxC = c;
    }
    if (tot >= 2) {
      repeatedAmtTotal += tot;
      repeatedAmtDom += maxC;
    }
  }
  if (repeatedAmtTotal >= 6) {
    const amtPrior = purityToPrior(repeatedAmtDom / repeatedAmtTotal, repeatedAmtTotal);
    priors['category.amount'] = amtPrior;
    priors['type.amount'] = amtPrior;
    priors['sms.amount'] = amtPrior;
  }

  // 3. Time-of-day bucket category concentration
  const paydayDays = detectPaydayDays(history);
  const bucketCats = new Map<string, Map<string, number>>();
  for (const t of categorized) {
    const cal = extractCalendarFeatures(t.date, t.time, paydayDays);
    const m = bucketCats.get(cal.timeBucket) || new Map<string, number>();
    m.set(t.category_id!, (m.get(t.category_id!) || 0) + 1);
    bucketCats.set(cal.timeBucket, m);
  }
  let timeTot = 0;
  let timePuritySum = 0;
  for (const m of bucketCats.values()) {
    let tot = 0;
    for (const c of m.values()) tot += c;
    if (tot < 3) continue;
    let h = 0;
    for (const c of m.values()) {
      const p = c / tot;
      h += p * p;
    }
    timeTot += tot;
    timePuritySum += tot * h;
  }
  if (timeTot >= 8) {
    const timePrior = purityToPrior(timePuritySum / timeTot, timeTot / 2);
    priors['category.time'] = timePrior;
    priors['account.time'] = timePrior;
    priors['sms.timeCalendar'] = timePrior;
  }

  // 4. SMS Merchant -> category consistency & static keyword rule accuracy
  const merchCats = new Map<string, Map<string, number>>();
  for (const s of smsHistory) {
    const merch = (s.merchant || '').trim().toLowerCase();
    if (!merch || !s.categoryId) continue;
    const m = merchCats.get(merch) || new Map<string, number>();
    m.set(s.categoryId, (m.get(s.categoryId) || 0) + 1);
    merchCats.set(merch, m);
  }
  for (const t of categorized) {
    const merch = (t.sms_merchant || t.payee || '').trim().toLowerCase();
    if (!merch) continue;
    const m = merchCats.get(merch) || new Map<string, number>();
    m.set(t.category_id!, (m.get(t.category_id!) || 0) + 1);
    merchCats.set(merch, m);
  }
  let merchTot = 0;
  let merchDom = 0;
  for (const m of merchCats.values()) {
    let tot = 0;
    let maxC = 0;
    for (const c of m.values()) {
      tot += c;
      if (c > maxC) maxC = c;
    }
    if (tot >= 2) {
      merchTot += tot;
      merchDom += maxC;
    }
  }
  if (merchTot >= 4) {
    const merchPrior = purityToPrior(merchDom / merchTot, merchTot);
    priors['sms.exactPayee'] = merchPrior;
    priors['category.payee'] = merchPrior;
  }

  return priors;
}

/**
 * Learns personalized model weights, SMS-vs-manual account recency scales, and account biases
 * from user corrections, positive confirmations, transaction history, and SMS ground-truth data.
 */
export function learnPersonalizedWeights(opts: {
  corrections: PredictionCorrection[];
  history: ScoringHistoryTxn[];
  smsHistory: SmsCalibrationSample[];
  confirmations?: ConfirmationAccumulator | null;
  activeAccountIds?: string[];
  nowEpochSec: number;
  nowIso?: string;
}): PersonalizedWeightsProfile {
  const tracker = new MarginTracker();
  const accountBiasRaw = new Map<string, number>();

  let manualCorrections = 0;
  let smsCorrections = 0;
  let smsConfirmations = 0;
  let smsMatched = 0;

  // 1. Fold in persisted positive confirmation margins (gentle 0.22x learning weight)
  if (opts.confirmations?.margins) {
    for (const [key, bucket] of Object.entries(opts.confirmations.margins)) {
      tracker.addRawBucket(key, bucket.num * 0.22, bucket.den * 0.22);
    }
  }

  // 2. Process explicit user corrections (strong 1.0x learning weight, 45d recency half-life)
  const correctedSmsIds = new Set<string>();
  for (const corr of opts.corrections) {
    const corrTs = Math.floor(Date.parse(corr.created_at) / 1000) || opts.nowEpochSec;
    const w = recencyWeight(corrTs, opts.nowEpochSec, CORRECTION_HALF_LIFE_DAYS);
    const ctx = parseJsonObj(corr.context_json);
    const predSignals = asSignalMap(ctx.predSignals);
    const actualSignals = asSignalMap(ctx.actualSignals);

    if (corr.source === 'manual_add') {
      manualCorrections += 1;

      if (corr.field === 'account') {
        if (corr.corrected_value) {
          accountBiasRaw.set(
            corr.corrected_value,
            (accountBiasRaw.get(corr.corrected_value) || 0) + w
          );
        }
        if (corr.predicted_value) {
          accountBiasRaw.set(
            corr.predicted_value,
            (accountBiasRaw.get(corr.predicted_value) || 0) - w * 0.85
          );
        }
      }

      if (predSignals || actualSignals) {
        const keys = new Set([
          ...Object.keys(predSignals || {}),
          ...Object.keys(actualSignals || {}),
        ]);
        for (const k of keys) {
          const margin = (actualSignals?.[k] || 0) - (predSignals?.[k] || 0);
          tracker.add(`${corr.field}.${k}`, margin, w);
        }
      } else {
        const legacyKey = inferLegacyManualReasonKey(
          corr.field,
          typeof ctx.reason === 'string' ? ctx.reason : null,
          Boolean(ctx.hasLocation)
        );
        if (legacyKey) {
          tracker.add(legacyKey, -0.8, w);
        }
        if (corr.field === 'category') {
          tracker.add('category.correction', 0.55, w);
        }
      }
    } else if (corr.source === 'sms_suggestion' && corr.field === 'category') {
      smsCorrections += 1;
      if (corr.sms_suggestion_id) correctedSmsIds.add(corr.sms_suggestion_id);

      if (predSignals || actualSignals) {
        const keys = new Set([
          ...Object.keys(predSignals || {}),
          ...Object.keys(actualSignals || {}),
        ]);
        for (const k of keys) {
          const margin = (actualSignals?.[k] || 0) - (predSignals?.[k] || 0);
          tracker.add(`sms.${k}`, margin, w);
        }
      } else {
        const legacyKey = inferLegacySmsReasonKey(
          typeof ctx.reason === 'string' ? ctx.reason : null
        );
        if (legacyKey) {
          tracker.add(legacyKey, -0.8, w);
        }
      }
      tracker.add('sms.correctionMemory', 0.5, w);
    }
  }

  // 3. Calibrate from SMS ground-truth history (accepted & matched_existing)
  for (const s of opts.smsHistory) {
    const w = recencyWeight(s.smsEpochSec, opts.nowEpochSec, CORRECTION_HALF_LIFE_DAYS);

    if (s.status === 'matched_existing') {
      smsMatched += 1;
    } else if (s.status === 'accepted' && !correctedSmsIds.has(s.id)) {
      if (s.predictedCategoryId && s.categoryId && s.predictedCategoryId === s.categoryId) {
        smsConfirmations += 1;
      } else if (
        s.predictedCategoryId &&
        s.categoryId &&
        s.predictedCategoryId !== s.categoryId
      ) {
        smsCorrections += 1;
      }
    }

    // Calibrate static keywordRule reliability against user's actual chosen category on SMS
    if (s.keywordCategoryId && s.categoryId) {
      if (s.keywordCategoryId === s.categoryId) {
        tracker.add('sms.keywordRule', 0.45, w * 0.4);
      } else {
        tracker.add('sms.keywordRule', -0.9, w * 0.85);
        tracker.add('sms.exactPayee', 0.45, w * 0.5);
        tracker.add('sms.correctionMemory', 0.55, w * 0.6);
      }
    }

    if (s.hasLocation && s.categoryId && s.predictedCategoryId === s.categoryId) {
      tracker.add('sms.location', 0.35, w * 0.3);
    }
  }

  // 4. Per-account manual vs pure-SMS recency scaling (prevents SMS-only cards from drowning out manual Cash)
  const accountRecencyScale: Record<string, number> = {};
  const accStats = new Map<string, { manual: number; smsAuto: number; matched: number }>();
  for (const t of opts.history) {
    const st = accStats.get(t.account_id) || { manual: 0, smsAuto: 0, matched: 0 };
    if (t.is_sms_auto) st.smsAuto += 1;
    else st.manual += 1;
    accStats.set(t.account_id, st);
  }
  for (const s of opts.smsHistory) {
    if (s.status === 'matched_existing') {
      const st = accStats.get(s.accountId) || { manual: 0, smsAuto: 0, matched: 0 };
      st.matched += 1;
      accStats.set(s.accountId, st);
    }
  }

  const distinctManualAccounts = Array.from(accStats.entries()).filter(
    ([, st]) => st.manual > 0
  ).length;
  const totalActiveAccs = opts.activeAccountIds ? opts.activeAccountIds.length : accStats.size;

  for (const [accId, st] of accStats.entries()) {
    if (totalActiveAccs <= 1 || st.smsAuto === 0 || distinctManualAccounts === 0) {
      accountRecencyScale[accId] = 1.0;
      continue;
    }
    const total = st.manual + st.smsAuto;
    // Smoothed manual entry share: high if user enters manually or matches existing; low if 100% auto-SMS
    const manualShare = (st.manual + st.matched * 0.75 + 2.0) / (total + 2.0);
    accountRecencyScale[accId] = round3(clamp(0.3 + 0.7 * manualShare, 0.3, 1.0));
  }

  const accountBias: Record<string, number> = {};
  for (const [accId, rawScore] of accountBiasRaw.entries()) {
    // Bounded additive score nudge in [-0.85, +0.85]
    accountBias[accId] = round3(clamp((rawScore / (2.0 + Math.abs(rawScore))) * 0.95, -0.85, 0.85));
  }

  // 5. Combine Bayesian margin multipliers with empirical user-history priors
  const priors = computeEmpiricalPriors(opts.history, opts.smsHistory);
  const scale = (base: number, key: string) =>
    round3(base * tracker.multiplier(key, priors[key] ?? 1.0));

  const manual: ManualWeightSet = {
    account: {
      recency: scale(DEFAULT_MANUAL_WEIGHTS.account.recency, 'account.recency'),
      location: scale(DEFAULT_MANUAL_WEIGHTS.account.location, 'account.location'),
      coarseLocation: scale(DEFAULT_MANUAL_WEIGHTS.account.coarseLocation, 'account.coarseLocation'),
      time: scale(DEFAULT_MANUAL_WEIGHTS.account.time, 'account.time'),
      calendar: scale(DEFAULT_MANUAL_WEIGHTS.account.calendar, 'account.calendar'),
      recurring: scale(DEFAULT_MANUAL_WEIGHTS.account.recurring, 'account.recurring'),
      sequence: scale(DEFAULT_MANUAL_WEIGHTS.account.sequence, 'account.sequence'),
    },
    type: {
      recency: scale(DEFAULT_MANUAL_WEIGHTS.type.recency, 'type.recency'),
      location: scale(DEFAULT_MANUAL_WEIGHTS.type.location, 'type.location'),
      coarseLocation: scale(DEFAULT_MANUAL_WEIGHTS.type.coarseLocation, 'type.coarseLocation'),
      time: scale(DEFAULT_MANUAL_WEIGHTS.type.time, 'type.time'),
      calendar: scale(DEFAULT_MANUAL_WEIGHTS.type.calendar, 'type.calendar'),
      recurring: scale(DEFAULT_MANUAL_WEIGHTS.type.recurring, 'type.recurring'),
      amount: scale(DEFAULT_MANUAL_WEIGHTS.type.amount, 'type.amount'),
    },
    category: {
      recency: scale(DEFAULT_MANUAL_WEIGHTS.category.recency, 'category.recency'),
      location: scale(DEFAULT_MANUAL_WEIGHTS.category.location, 'category.location'),
      coarseLocation: scale(
        DEFAULT_MANUAL_WEIGHTS.category.coarseLocation,
        'category.coarseLocation'
      ),
      time: scale(DEFAULT_MANUAL_WEIGHTS.category.time, 'category.time'),
      calendar: scale(DEFAULT_MANUAL_WEIGHTS.category.calendar, 'category.calendar'),
      recurring: scale(DEFAULT_MANUAL_WEIGHTS.category.recurring, 'category.recurring'),
      amount: scale(DEFAULT_MANUAL_WEIGHTS.category.amount, 'category.amount'),
      amountMagnitude: scale(
        DEFAULT_MANUAL_WEIGHTS.category.amountMagnitude,
        'category.amountMagnitude'
      ),
      payee: scale(DEFAULT_MANUAL_WEIGHTS.category.payee, 'category.payee'),
      sequence: scale(DEFAULT_MANUAL_WEIGHTS.category.sequence, 'category.sequence'),
      correction: scale(DEFAULT_MANUAL_WEIGHTS.category.correction, 'category.correction'),
    },
  };

  const smsCategory: SmsCategoryWeightSet = {
    exactPayee: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.exactPayee, 'sms.exactPayee'),
    fuzzyMerchant: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.fuzzyMerchant, 'sms.fuzzyMerchant'),
    correctionMemory: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.correctionMemory, 'sms.correctionMemory'),
    keywordRule: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.keywordRule, 'sms.keywordRule'),
    location: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.location, 'sms.location'),
    coarseLocation: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.coarseLocation, 'sms.coarseLocation'),
    amount: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.amount, 'sms.amount'),
    amountMagnitude: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.amountMagnitude, 'sms.amountMagnitude'),
    recurring: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.recurring, 'sms.recurring'),
    sequence: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.sequence, 'sms.sequence'),
    timeCalendar: scale(DEFAULT_SMS_CATEGORY_WEIGHTS.timeCalendar, 'sms.timeCalendar'),
  };

  // Build compact human-readable badges for any feature shifted >= 12% from baseline
  const trackedRatios: Array<{ label: string; ratio: number }> = [
    { label: 'Location', ratio: manual.category.location / DEFAULT_MANUAL_WEIGHTS.category.location },
    {
      label: 'Area GPS',
      ratio: manual.category.coarseLocation / DEFAULT_MANUAL_WEIGHTS.category.coarseLocation,
    },
    { label: 'Amount', ratio: manual.category.amount / DEFAULT_MANUAL_WEIGHTS.category.amount },
    { label: 'Payee', ratio: manual.category.payee / DEFAULT_MANUAL_WEIGHTS.category.payee },
    { label: 'Time', ratio: manual.category.time / DEFAULT_MANUAL_WEIGHTS.category.time },
    { label: 'Sequence', ratio: manual.category.sequence / DEFAULT_MANUAL_WEIGHTS.category.sequence },
    { label: 'Calendar', ratio: manual.category.calendar / DEFAULT_MANUAL_WEIGHTS.category.calendar },
    { label: 'Recurring', ratio: manual.category.recurring / DEFAULT_MANUAL_WEIGHTS.category.recurring },
    { label: 'SMS Merchant', ratio: smsCategory.exactPayee / DEFAULT_SMS_CATEGORY_WEIGHTS.exactPayee },
    { label: 'SMS Keywords', ratio: smsCategory.keywordRule / DEFAULT_SMS_CATEGORY_WEIGHTS.keywordRule },
  ];

  const summaryBadges = trackedRatios
    .filter((x) => Math.abs(x.ratio - 1) >= 0.12)
    .sort((a, b) => Math.abs(b.ratio - 1) - Math.abs(a.ratio - 1))
    .slice(0, 4)
    .map((x) => `${x.label} ${x.ratio.toFixed(2)}x`);

  return {
    version: 1,
    updatedAt: opts.nowIso || new Date(opts.nowEpochSec * 1000).toISOString(),
    sampleCounts: {
      manualCorrections,
      manualConfirmations: opts.confirmations?.manualCount || 0,
      smsCorrections,
      smsConfirmations: smsConfirmations + (opts.confirmations?.smsCount || 0),
      smsMatched,
    },
    manual,
    smsCategory,
    accountRecencyScale,
    accountBias,
    summaryBadges,
  };
}
