import type { Category, PredictionCorrection, TransactionType } from './types';
import { haversineMeters } from '../utils/geo';

export type TimeBucket = 'morning' | 'midday' | 'afternoon' | 'evening' | 'night';

export interface CalendarFeatures {
  yearMonth: string; // YYYY-MM
  dayOfMonth: number; // 1..31
  dayOfWeek: number; // 0 (Sun) .. 6 (Sat)
  hour: number; // 0..23
  timeBucket: TimeBucket;
  isWeekend: boolean;
  isPaydayWindow: boolean;
}

export interface ScoringHistoryTxn {
  id: string;
  account_id: string;
  type: TransactionType;
  amount: number;
  category_id: string | null;
  category_name: string | null;
  date: string;
  time: string | null;
  timestamp_unix: number;
  payee: string | null;
  latitude: number | null;
  longitude: number | null;
  is_sms_auto?: boolean;
  sms_merchant?: string | null;
}

export interface ExplicitRecurringRuleInput {
  id: string;
  account_id: string;
  type: TransactionType;
  amount: number;
  category_id: string | null;
  payee: string | null;
  frequency: string;
  anchor_date: string;
  effective_next_date: string;
  active: boolean;
}

export interface RecurringPatternMatch {
  accountId: string;
  type: TransactionType;
  categoryId: string | null;
  amount: number;
  payee: string | null;
  label: string;
  confidence: number;
  source: 'recurring_rule' | 'detected_recurring';
}

export interface AmountPill {
  amount: number;
  label: string;
  source: 'recurring' | 'location' | 'history';
  stat: 'exact' | 'mode' | 'median';
  accountId?: string;
  type?: TransactionType;
  categoryId?: string | null;
  payee?: string | null;
}

export interface NearbyScoredTxn {
  txn: ScoringHistoryTxn;
  distMeters: number;
  distWeight: number;
}

export const RECENCY_HALF_LIFE_DAYS = 30;
const RECENCY_FLOOR = 0.05;
const DEFAULT_PAYDAY_DAYS = [1, 15, 30];

const MERCHANT_STOP_WORDS = new Set([
  'tbilisi',
  'georgia',
  'batumi',
  'kutaisi',
  'ltd',
  'llc',
  'jsc',
  'inc',
  'shop',
  'store',
  'market',
  'pos',
  'card',
  'payment',
  'geo',
  'the',
]);

export const SMS_KEYWORD_RULES: Array<{ pattern: RegExp; targets: string[] }> = [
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

export function resolveSmsKeywordCategoryId(
  type: TransactionType,
  kind: string,
  merchant: string | null | undefined,
  validCategories: Pick<Category, 'id' | 'name'>[]
): string | null {
  if (type === 'transfer' || validCategories.length === 0) return null;

  const findByNames = (names: string[]): string | null => {
    for (const target of names) {
      const hit = validCategories.find((c) => c.name.trim().toLowerCase() === target);
      if (hit) return hit.id;
    }
    for (const target of names) {
      const hit = validCategories.find((c) => c.name.trim().toLowerCase().includes(target));
      if (hit) return hit.id;
    }
    return null;
  };

  if (type === 'income') {
    if (kind === 'interest_income' || kind.includes('interest')) {
      return findByNames(['interest & yield', 'investments & dividends']);
    }
    if (kind === 'refund' || kind.includes('refund')) {
      return findByNames(['refunds & reimbursements', 'other income']);
    }
    return null;
  }

  if (merchant) {
    for (const rule of SMS_KEYWORD_RULES) {
      if (rule.pattern.test(merchant)) {
        const hit = findByNames(rule.targets);
        if (hit) return hit;
      }
    }
  }
  return null;
}

export function recencyWeight(
  txnEpochSec: number,
  nowEpochSec: number,
  halfLifeDays = RECENCY_HALF_LIFE_DAYS
): number {
  const ageDays = Math.max(0, (nowEpochSec - txnEpochSec) / 86400);
  return Math.max(RECENCY_FLOOR, Math.exp((-ageDays * Math.LN2) / halfLifeDays));
}

export function hourToTimeBucket(hour: number): TimeBucket {
  if (hour >= 5 && hour <= 10) return 'morning';
  if (hour >= 11 && hour <= 14) return 'midday';
  if (hour >= 15 && hour <= 17) return 'afternoon';
  if (hour >= 18 && hour <= 21) return 'evening';
  return 'night';
}

export function parseYmdParts(dateYmd: string): { y: number; m: number; d: number } {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateYmd.trim());
  if (!m) {
    return { y: 2026, m: 1, d: 1 };
  }
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

export function parseHour(timeStr: string | null | undefined): number {
  if (!timeStr) return 12;
  const m = /^(\d{1,2}):/.exec(timeStr.trim());
  if (!m) return 12;
  const h = Number(m[1]);
  return Number.isFinite(h) && h >= 0 && h <= 23 ? h : 12;
}

export function circularDayOfMonthDiff(d1: number, d2: number): number {
  const raw = Math.abs(d1 - d2);
  return Math.min(raw, Math.abs(30 - raw));
}

/**
 * Checks whether `dayOfMonth` falls in the payday window `[-1, +4]` days
 * (circular across month boundary) around any payday anchor day.
 */
export function isDayInPaydayWindow(dayOfMonth: number, paydayDays: number[]): boolean {
  for (const anchor of paydayDays) {
    const forward = (dayOfMonth - anchor + 30) % 30;
    const backward = (anchor - dayOfMonth + 30) % 30;
    if (forward <= 4 || backward <= 1) {
      return true;
    }
  }
  return false;
}

/**
 * Learns payday anchor days from historical income transactions (salary / major inflows).
 * Falls back to standard payday anchors `[1, 15, 30]` when fewer than 2 incomes exist.
 */
export function detectPaydayDays(history: ScoringHistoryTxn[]): number[] {
  const incomes = history.filter((t) => t.type === 'income' && t.amount > 0);
  if (incomes.length < 2) {
    return DEFAULT_PAYDAY_DAYS;
  }

  const salaryLike = incomes.filter((t) => {
    const cname = (t.category_name || '').toLowerCase();
    return cname.includes('salary') || cname.includes('wage') || cname.includes('payroll');
  });
  const pool = salaryLike.length >= 2 ? salaryLike : incomes;

  const sortedAmts = pool.map((t) => t.amount).sort((a, b) => a - b);
  const medianAmt = sortedAmts[Math.floor(sortedAmts.length / 2)] || 0;
  const majorIncomes = pool.filter((t) => t.amount >= medianAmt * 0.65);

  const dayCounts = new Map<number, number>();
  for (const t of majorIncomes) {
    const { d } = parseYmdParts(t.date);
    dayCounts.set(d, (dayCounts.get(d) || 0) + 1);
  }

  const ranked = Array.from(dayCounts.entries())
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .filter(([, cnt]) => cnt >= 2 || majorIncomes.length <= 3)
    .slice(0, 3)
    .map(([day]) => day);

  return ranked.length > 0 ? ranked : DEFAULT_PAYDAY_DAYS;
}

export function extractCalendarFeatures(
  dateYmd: string,
  timeStr: string | null | undefined,
  paydayDays: number[]
): CalendarFeatures {
  const { y, m, d } = parseYmdParts(dateYmd);
  const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const hour = parseHour(timeStr);
  const yearMonth = `${y}-${String(m).padStart(2, '0')}`;
  return {
    yearMonth,
    dayOfMonth: d,
    dayOfWeek: utcDay,
    hour,
    timeBucket: hourToTimeBucket(hour),
    isWeekend: utcDay === 0 || utcDay === 6,
    isPaydayWindow: isDayInPaydayWindow(d, paydayDays),
  };
}

export function tokenizeMerchant(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9\u10a0-\u10ff\u0400-\u04ff]+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const tokens = cleaned
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !/^\d+$/.test(t) && !MERCHANT_STOP_WORDS.has(t));
  return Array.from(new Set(tokens));
}

export function merchantTokenOverlap(a: string | null | undefined, b: string | null | undefined): number {
  const ta = tokenizeMerchant(a);
  const tb = tokenizeMerchant(b);
  if (ta.length === 0 || tb.length === 0) return 0;
  const setB = new Set(tb);
  let shared = 0;
  for (const tok of ta) {
    if (setB.has(tok)) shared += 1;
  }
  if (shared === 0) return 0;
  return shared / Math.min(ta.length, tb.length);
}

export function clusterNearbyHistory(
  history: ScoringHistoryTxn[],
  latitude: number | null,
  longitude: number | null,
  radiusMeters = 20
): NearbyScoredTxn[] {
  if (latitude === null || longitude === null) return [];
  const nearby: NearbyScoredTxn[] = [];
  for (const txn of history) {
    if (txn.latitude == null || txn.longitude == null) continue;
    const dist = haversineMeters(latitude, longitude, txn.latitude, txn.longitude);
    if (dist <= radiusMeters) {
      nearby.push({
        txn,
        distMeters: dist,
        distWeight: Math.exp(-dist / 15),
      });
    }
  }
  return nearby;
}

/**
 * Detects exact recurring / subscription obligations due near `nowFeatures.dayOfMonth` (±2 days)
 * from both explicit `recurring_transactions` and learned multi-month historical patterns.
 */
export function detectDueRecurringPatterns(
  history: ScoringHistoryTxn[],
  explicitRules: ExplicitRecurringRuleInput[],
  nowFeatures: CalendarFeatures,
  nowDateYmd: string
): RecurringPatternMatch[] {
  const results: RecurringPatternMatch[] = [];
  const seenKeys = new Set<string>();

  const nowEpochDay = Math.floor(
    Date.UTC(
      parseYmdParts(nowDateYmd).y,
      parseYmdParts(nowDateYmd).m - 1,
      parseYmdParts(nowDateYmd).d
    ) / 86_400_000
  );

  // 1. Explicit active recurring rules due within ±2 days
  for (const rule of explicitRules) {
    if (!rule.active || rule.type === 'transfer') continue;
    const dueParts = parseYmdParts(rule.effective_next_date);
    const dueEpochDay = Math.floor(
      Date.UTC(dueParts.y, dueParts.m - 1, dueParts.d) / 86_400_000
    );
    const diffDays = Math.abs(dueEpochDay - nowEpochDay);
    if (diffDays <= 2) {
      const key = `${rule.account_id}|${rule.type}|${rule.category_id || ''}|${Math.round(rule.amount * 100)}`;
      seenKeys.add(key);
      results.push({
        accountId: rule.account_id,
        type: rule.type,
        categoryId: rule.category_id,
        amount: rule.amount,
        payee: rule.payee,
        label: rule.payee || 'Scheduled',
        confidence: 1.0,
        source: 'recurring_rule',
      });
    }
  }

  // 2. Implicit recurring / subscription detection from historical transactions
  type GroupBucket = {
    accountId: string;
    type: TransactionType;
    categoryId: string | null;
    payee: string | null;
    label: string;
    items: Array<{ amount: number; day: number; ym: string }>;
  };

  const groups = new Map<string, GroupBucket>();
  for (const t of history) {
    if (t.type === 'transfer' || t.amount <= 0) continue;
    const normPayee = t.payee ? t.payee.trim().toLowerCase() : '';
    const amountBucket = Math.round(t.amount * 100);
    const groupKey = normPayee
      ? `p|${t.account_id}|${t.type}|${t.category_id || ''}|${normPayee}`
      : `a|${t.account_id}|${t.type}|${t.category_id || ''}|${amountBucket}`;
    const parts = parseYmdParts(t.date);
    const ym = `${parts.y}-${String(parts.m).padStart(2, '0')}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.items.push({ amount: t.amount, day: parts.d, ym });
    } else {
      groups.set(groupKey, {
        accountId: t.account_id,
        type: t.type,
        categoryId: t.category_id,
        payee: t.payee,
        label: t.payee || t.category_name || 'Recurring',
        items: [{ amount: t.amount, day: parts.d, ym }],
      });
    }
  }

  for (const g of groups.values()) {
    // Must appear across >= 2 distinct months, and NOT already logged this month
    const distinctMonths = new Set(g.items.map((x) => x.ym));
    if (distinctMonths.size < 2 || distinctMonths.has(nowFeatures.yearMonth)) {
      continue;
    }

    // Check consistent amount (±2% or ±0.02 from median)
    const amts = g.items.map((x) => x.amount).sort((a, b) => a - b);
    const medianAmt = amts[Math.floor(amts.length / 2)];
    const consistentAmt = g.items.filter(
      (x) => Math.abs(x.amount - medianAmt) <= Math.max(0.02, medianAmt * 0.02)
    );
    const consistentMonths = new Set(consistentAmt.map((x) => x.ym));
    if (consistentMonths.size < 2) continue;

    // Check consistent day-of-month (spread <= 3 days from median day)
    const days = consistentAmt.map((x) => x.day).sort((a, b) => a - b);
    const medianDay = days[Math.floor(days.length / 2)];
    const maxSpread = consistentAmt.reduce(
      (max, x) => Math.max(max, circularDayOfMonthDiff(x.day, medianDay)),
      0
    );
    if (maxSpread > 3) continue;

    // Due near today's day-of-month (±2 days)
    if (circularDayOfMonthDiff(nowFeatures.dayOfMonth, medianDay) > 2) continue;

    const dedupKey = `${g.accountId}|${g.type}|${g.categoryId || ''}|${Math.round(medianAmt * 100)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    results.push({
      accountId: g.accountId,
      type: g.type,
      categoryId: g.categoryId,
      amount: Math.round(medianAmt * 100) / 100,
      payee: g.payee,
      label: g.label,
      confidence: Math.min(0.95, 0.65 + 0.1 * (consistentMonths.size - 2)),
      source: 'detected_recurring',
    });
  }

  return results.sort((a, b) => b.confidence - a.confidence || b.amount - a.amount);
}

export function weightedMedian(entries: Array<{ value: number; weight: number }>): number | null {
  if (entries.length === 0) return null;
  const sorted = [...entries].sort((a, b) => a.value - b.value);
  const totalWeight = sorted.reduce((sum, e) => sum + e.weight, 0);
  if (totalWeight <= 0) return sorted[Math.floor(sorted.length / 2)].value;
  let acc = 0;
  for (const e of sorted) {
    acc += e.weight;
    if (acc >= totalWeight / 2) {
      return Math.round(e.value * 100) / 100;
    }
  }
  return Math.round(sorted[sorted.length - 1].value * 100) / 100;
}

export function computeTopAmountPills(opts: {
  dueRecurring: RecurringPatternMatch[];
  nearbyCluster: NearbyScoredTxn[];
  history: ScoringHistoryTxn[];
  corrections?: PredictionCorrection[];
  accountId: string | null;
  type: TransactionType;
  categoryId: string | null;
  nowEpochSec: number;
  maxPills?: number;
}): AmountPill[] {
  const maxPills = opts.maxPills ?? 5;
  const pills: AmountPill[] = [];
  const seenCents = new Set<number>();

  // Build recency-weighted boost/penalty map from user amount corrections
  const correctedBoostByCents = new Map<number, number>();
  if (opts.corrections && opts.corrections.length > 0) {
    for (const c of opts.corrections) {
      if (c.source !== 'manual_add' || c.field !== 'amount') continue;
      let ctxAcc: string | null = null;
      let ctxType: string | null = null;
      try {
        const parsed = c.context_json ? (JSON.parse(c.context_json) as Record<string, unknown>) : null;
        ctxAcc = typeof parsed?.accountId === 'string' ? parsed.accountId : null;
        ctxType = typeof parsed?.type === 'string' ? parsed.type : null;
      } catch {
        // ignore malformed context
      }
      if (opts.accountId && ctxAcc && ctxAcc !== opts.accountId) continue;
      if (ctxType && ctxType !== opts.type) continue;

      const corrTs = Math.floor(Date.parse(c.created_at) / 1000) || opts.nowEpochSec;
      const cw = recencyWeight(corrTs, opts.nowEpochSec);
      const corrAmt = c.corrected_value ? Number(c.corrected_value) : NaN;
      const predAmt = c.predicted_value ? Number(c.predicted_value) : NaN;

      if (Number.isFinite(corrAmt) && corrAmt > 0) {
        const cents = Math.round(corrAmt * 100);
        correctedBoostByCents.set(cents, (correctedBoostByCents.get(cents) || 0) + cw * 1.15);
      }
      if (Number.isFinite(predAmt) && predAmt > 0) {
        const cents = Math.round(predAmt * 100);
        correctedBoostByCents.set(cents, (correctedBoostByCents.get(cents) || 0) - cw * 0.45);
      }
    }
  }

  const pushPill = (pill: AmountPill) => {
    if (pills.length >= maxPills) return;
    const rounded = Math.round(pill.amount * 100) / 100;
    if (!Number.isFinite(rounded) || rounded <= 0) return;
    const cents = Math.round(rounded * 100);
    if (seenCents.has(cents)) return;
    seenCents.add(cents);
    pills.push({ ...pill, amount: rounded });
  };

  // 1. Exact recurring / subscription matches due now
  const matchingRecurring = opts.dueRecurring.filter(
    (r) =>
      (!opts.accountId || r.accountId === opts.accountId) &&
      (opts.type === 'transfer' || r.type === opts.type)
  );
  const recurringPool = matchingRecurring.length > 0 ? matchingRecurring : opts.dueRecurring;
  for (const r of recurringPool.slice(0, 2)) {
    pushPill({
      amount: r.amount,
      label: `↻ ${r.label}`,
      source: 'recurring',
      stat: 'exact',
      accountId: r.accountId,
      type: r.type,
      categoryId: r.categoryId,
      payee: r.payee,
    });
  }

  const extractModesAndMedian = (
    items: Array<{ amount: number; weight: number }>,
    source: 'location' | 'history',
    prefix: string
  ) => {
    if (items.length === 0) return;
    const buckets = new Map<number, { amount: number; weight: number; count: number }>();
    for (const it of items) {
      const cents = Math.round(it.amount * 100);
      const prev = buckets.get(cents);
      if (prev) {
        prev.weight += it.weight;
        prev.count += 1;
      } else {
        buckets.set(cents, { amount: cents / 100, weight: it.weight, count: 1 });
      }
    }

      for (const [cents, entry] of buckets.entries()) {
        const adj = correctedBoostByCents.get(cents) || 0;
        if (adj !== 0) {
          entry.weight = Math.max(0.05, entry.weight + adj);
        }
      }

    const modes = Array.from(buckets.values())
      .sort((a, b) => b.weight - a.weight || b.count - a.count)
      .slice(0, 2);

    for (const m of modes) {
      pushPill({
        amount: m.amount,
        label: prefix ? `${prefix} ${m.amount}` : `${m.amount}`,
        source,
        stat: 'mode',
      });
    }

    if (items.length >= 2) {
      const med = weightedMedian(items.map((it) => ({ value: it.amount, weight: it.weight })));
      if (med !== null) {
        pushPill({
          amount: med,
          label: prefix ? `${prefix} ~${med}` : `~${med}`,
          source,
          stat: 'median',
        });
      }
    }
  };

  // 2. Per-location-cluster mode + median
  if (opts.nearbyCluster.length >= 3) {
    const locTyped = opts.nearbyCluster.filter((n) => n.txn.type === opts.type);
    const locAccTyped = opts.accountId
      ? locTyped.filter((n) => n.txn.account_id === opts.accountId)
      : locTyped;
    const locPool = locAccTyped.length >= 2 ? locAccTyped : locTyped;
    extractModesAndMedian(
      locPool.map((n) => ({
        amount: n.txn.amount,
        weight: recencyWeight(n.txn.timestamp_unix, opts.nowEpochSec) * n.distWeight,
      })),
      'location',
      '📍'
    );
  }

  // 3. Account + category (or account) history mode + median
  if (opts.accountId && pills.length < maxPills) {
    const accTyped = opts.history.filter(
      (t) => t.account_id === opts.accountId && t.type === opts.type && t.amount > 0
    );
    const catFiltered = opts.categoryId
      ? accTyped.filter((t) => t.category_id === opts.categoryId)
      : accTyped;
    const histPool = catFiltered.length >= 2 ? catFiltered : accTyped;

    extractModesAndMedian(
      histPool.map((t) => ({
        amount: t.amount,
        weight: recencyWeight(t.timestamp_unix, opts.nowEpochSec),
      })),
      'history',
      ''
    );
  }

  return pills;
}
