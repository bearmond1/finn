import type { Category } from './types';
import type { ExpenseCategoryRow } from './transactions';
import { convertToBaseCurrency } from '../services/fx-math';
import { getCurrentDateString } from '../utils/datetime';
import { formatMoney, round2 } from '../utils/format';

export type WidgetPeriodPreset =
  | '7d'
  | '14d'
  | '30d'
  | '90d'
  | 'this_month'
  | 'this_year'
  | 'custom';

export interface WidgetPeriodConfig {
  preset: WidgetPeriodPreset;
  customDays?: number;
}

export interface WidgetVisibilityConfig {
  showPieChart: boolean;
  showTrend: boolean;
}

export interface PeriodDateWindows {
  currentStart: string;
  currentEnd: string;
  previousStart: string;
  previousEnd: string;
  label: string;
  shortLabel: string;
  previousLabel: string;
  dayCount: number;
}

export interface CategoryTrendItem {
  key: string;
  categoryId: string | null;
  name: string;
  icon: string;
  color: string;
  currentAmount: number;
  previousAmount: number;
  delta: number;
  deltaPercent: number | null; // null when previousAmount === 0 and currentAmount > 0 ("NEW")
  direction: 'up' | 'down' | 'flat' | 'new';
}

export interface CategoryTrendSummary {
  items: CategoryTrendItem[];
  currentTotal: number;
  previousTotal: number;
  totalDelta: number;
  totalDeltaPercent: number | null;
  currency: string;
}

export const DEFAULT_WIDGET_PERIOD: WidgetPeriodConfig = { preset: '30d' };

const VALID_PRESETS = new Set<WidgetPeriodPreset>([
  '7d',
  '14d',
  '30d',
  '90d',
  'this_month',
  'this_year',
  'custom',
]);

export function sanitizeWidgetPeriod(raw: unknown): WidgetPeriodConfig {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      try {
        return sanitizeWidgetPeriod(JSON.parse(trimmed));
      } catch {
        return DEFAULT_WIDGET_PERIOD;
      }
    }
    if (VALID_PRESETS.has(trimmed as WidgetPeriodPreset)) {
      return { preset: trimmed as WidgetPeriodPreset };
    }
    return DEFAULT_WIDGET_PERIOD;
  }

  if (raw && typeof raw === 'object') {
    const obj = raw as { preset?: unknown; customDays?: unknown };
    const preset =
      typeof obj.preset === 'string' && VALID_PRESETS.has(obj.preset as WidgetPeriodPreset)
        ? (obj.preset as WidgetPeriodPreset)
        : '30d';
    if (preset === 'custom') {
      const n = Number(obj.customDays);
      const clamped = Number.isFinite(n) ? Math.max(1, Math.min(365, Math.round(n))) : 30;
      return { preset: 'custom', customDays: clamped };
    }
    return { preset };
  }

  return DEFAULT_WIDGET_PERIOD;
}

function addDaysLocal(base: Date, deltaDays: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + deltaDays);
}

function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(year, monthIndex0 + 1, 0).getDate();
}

function inclusiveDaySpan(start: Date, end: Date): number {
  const s = Date.UTC(start.getFullYear(), start.getMonth(), start.getDate());
  const e = Date.UTC(end.getFullYear(), end.getMonth(), end.getDate());
  return Math.max(1, Math.round((e - s) / 86_400_000) + 1);
}

/**
 * Computes current and immediately preceding apples-to-apples date windows
 * (`YYYY-MM-DD`, inclusive) for both Pie Chart and Category Trend widgets.
 */
export function resolvePeriodWindows(
  config: WidgetPeriodConfig,
  now: Date = new Date()
): PeriodDateWindows {
  const safe = sanitizeWidgetPeriod(config);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const currentEnd = getCurrentDateString(today);

  if (safe.preset === 'this_month') {
    const curStartDate = new Date(today.getFullYear(), today.getMonth(), 1);
    const prevMonthYear = today.getMonth() === 0 ? today.getFullYear() - 1 : today.getFullYear();
    const prevMonthIdx = today.getMonth() === 0 ? 11 : today.getMonth() - 1;
    const prevStartDate = new Date(prevMonthYear, prevMonthIdx, 1);
    const prevEndDay = Math.min(today.getDate(), daysInMonth(prevMonthYear, prevMonthIdx));
    const prevEndDate = new Date(prevMonthYear, prevMonthIdx, prevEndDay);
    return {
      currentStart: getCurrentDateString(curStartDate),
      currentEnd,
      previousStart: getCurrentDateString(prevStartDate),
      previousEnd: getCurrentDateString(prevEndDate),
      label: 'This Month',
      shortLabel: 'MTD',
      previousLabel: 'Prev Month MTD',
      dayCount: inclusiveDaySpan(curStartDate, today),
    };
  }

  if (safe.preset === 'this_year') {
    const curStartDate = new Date(today.getFullYear(), 0, 1);
    const prevYear = today.getFullYear() - 1;
    const prevStartDate = new Date(prevYear, 0, 1);
    const prevEndDay = Math.min(today.getDate(), daysInMonth(prevYear, today.getMonth()));
    const prevEndDate = new Date(prevYear, today.getMonth(), prevEndDay);
    return {
      currentStart: getCurrentDateString(curStartDate),
      currentEnd,
      previousStart: getCurrentDateString(prevStartDate),
      previousEnd: getCurrentDateString(prevEndDate),
      label: 'This Year',
      shortLabel: 'YTD',
      previousLabel: 'Prev Year YTD',
      dayCount: inclusiveDaySpan(curStartDate, today),
    };
  }

  const days =
    safe.preset === '7d'
      ? 7
      : safe.preset === '14d'
        ? 14
        : safe.preset === '90d'
          ? 90
          : safe.preset === 'custom'
            ? Math.max(1, Math.min(365, safe.customDays ?? 30))
            : 30;

  const curStartDate = addDaysLocal(today, -(days - 1));
  const prevEndDate = addDaysLocal(curStartDate, -1);
  const prevStartDate = addDaysLocal(prevEndDate, -(days - 1));

  return {
    currentStart: getCurrentDateString(curStartDate),
    currentEnd,
    previousStart: getCurrentDateString(prevStartDate),
    previousEnd: getCurrentDateString(prevEndDate),
    label: `Last ${days} Days`,
    shortLabel: `${days}D`,
    previousLabel: `Prev ${days}D`,
    dayCount: days,
  };
}

/**
 * Aggregates current vs previous period expenses by category (converting currencies via FX rates)
 * and ranks categories by largest absolute spending change.
 */
export function buildCategoryTrendComparison(
  currentRows: ExpenseCategoryRow[],
  previousRows: ExpenseCategoryRow[],
  displayCurrency: string,
  fxRates: Record<string, number>
): CategoryTrendSummary {
  const map = new Map<
    string,
    {
      key: string;
      categoryId: string | null;
      name: string;
      icon: string;
      color: string;
      currentAmount: number;
      previousAmount: number;
    }
  >();

  const accumulate = (rows: ExpenseCategoryRow[], bucket: 'currentAmount' | 'previousAmount') => {
    for (const row of rows) {
      const converted =
        row.currency.toUpperCase() === displayCurrency.toUpperCase()
          ? row.amount
          : convertToBaseCurrency(row.amount, row.currency, displayCurrency, fxRates);
      if (!Number.isFinite(converted) || converted <= 0) continue;

      const key = row.category_id || `name:${row.category_name.toLowerCase()}`;
      const existing = map.get(key);
      if (existing) {
        existing[bucket] += converted;
      } else {
        map.set(key, {
          key,
          categoryId: row.category_id,
          name: row.category_name,
          icon: row.category_icon || '📦',
          color: row.category_color || '#6C757D',
          currentAmount: bucket === 'currentAmount' ? converted : 0,
          previousAmount: bucket === 'previousAmount' ? converted : 0,
        });
      }
    }
  };

  accumulate(currentRows, 'currentAmount');
  accumulate(previousRows, 'previousAmount');

  let currentTotal = 0;
  let previousTotal = 0;
  const items: CategoryTrendItem[] = [];

  for (const entry of map.values()) {
    const cur = round2(entry.currentAmount);
    const prev = round2(entry.previousAmount);
    if (cur <= 0 && prev <= 0) continue;
    currentTotal += cur;
    previousTotal += prev;

    const delta = round2(cur - prev);
    let deltaPercent: number | null = null;
    let direction: CategoryTrendItem['direction'] = 'flat';

    if (prev <= 0 && cur > 0) {
      deltaPercent = null;
      direction = 'new';
    } else if (prev > 0) {
      deltaPercent = round2((delta / prev) * 100);
      if (delta > 0.005) direction = 'up';
      else if (delta < -0.005) direction = 'down';
      else direction = 'flat';
    }

    items.push({
      key: entry.key,
      categoryId: entry.categoryId,
      name: entry.name,
      icon: entry.icon,
      color: entry.color,
      currentAmount: cur,
      previousAmount: prev,
      delta,
      deltaPercent,
      direction,
    });
  }

  items.sort((a, b) => {
    const absDiff = Math.abs(b.delta) - Math.abs(a.delta);
    if (Math.abs(absDiff) > 0.005) return absDiff;
    return b.currentAmount - a.currentAmount;
  });

  const roundedCurrent = round2(currentTotal);
  const roundedPrevious = round2(previousTotal);
  const totalDelta = round2(roundedCurrent - roundedPrevious);
  const totalDeltaPercent =
    roundedPrevious > 0 ? round2((totalDelta / roundedPrevious) * 100) : null;

  return {
    items,
    currentTotal: roundedCurrent,
    previousTotal: roundedPrevious,
    totalDelta,
    totalDeltaPercent,
    currency: displayCurrency,
  };
}

/**
 * Returns `[categoryId, ...allDescendantIds]` for convenient parent-category filtering.
 */
export function expandCategoryWithDescendants(
  rootId: string,
  categories: Pick<Category, 'id' | 'parent_id'>[]
): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const c of categories) {
    if (!c.parent_id) continue;
    const list = childrenByParent.get(c.parent_id) || [];
    list.push(c.id);
    childrenByParent.set(c.parent_id, list);
  }

  const result: string[] = [];
  const visited = new Set<string>();
  const queue = [rootId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (visited.has(cur)) continue;
    visited.add(cur);
    result.push(cur);
    const kids = childrenByParent.get(cur) || [];
    for (const k of kids) {
      if (!visited.has(k)) queue.push(k);
    }
  }
  return result;
}

export function formatDeltaBadge(
  delta: number,
  deltaPercent: number | null,
  direction: CategoryTrendItem['direction']
): string {
  if (direction === 'new') return 'NEW';
  if (direction === 'flat' || deltaPercent === null) return '0%';
  const arrow = direction === 'up' ? '▲' : '▼';
  const sign = deltaPercent > 0 ? '+' : '';
  const roundedPct = Math.abs(deltaPercent) >= 10 ? Math.round(deltaPercent) : round2(deltaPercent);
  return `${arrow} ${sign}${roundedPct}%`;
}

export function formatCompactSignedDelta(delta: number): string {
  if (Math.abs(delta) < 0.005) return '0';
  const sign = delta > 0 ? '+' : '-';
  const abs = Math.abs(delta);
  return `${sign}${formatMoney(abs, abs >= 100 ? 0 : 2)}`;
}
