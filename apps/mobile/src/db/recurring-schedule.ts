import type { RecurringFrequency, RecurringTransaction } from './types';
import {
  addCalendarDays,
  daysInMonth,
  formatYMD,
  getCurrentDateString,
  getCurrentTimeString,
  normalizeTimeString,
  parseYMD,
} from '../utils/datetime';

export { addCalendarDays };

/**
 * Advances `currentDueDate` by one recurrence interval while preserving
 * `anchorDate` end-of-month / leap-day semantics.
 */
export function advanceRecurringDate(
  currentDueDate: string,
  anchorDate: string,
  frequency: RecurringFrequency,
  intervalCount = 1
): string {
  const step = Math.max(1, Math.floor(intervalCount || 1));
  if (frequency === 'daily') {
    return addCalendarDays(currentDueDate, step);
  }
  if (frequency === 'weekly') {
    return addCalendarDays(currentDueDate, step * 7);
  }

  const curr = parseYMD(currentDueDate);
  const anchor = parseYMD(anchorDate);

  if (frequency === 'monthly') {
    const totalMonths = curr.year * 12 + (curr.month - 1) + step;
    const nextY = Math.floor(totalMonths / 12);
    const nextM = (totalMonths % 12) + 1;
    const nextD = Math.min(anchor.day, daysInMonth(nextY, nextM));
    return formatYMD(nextY, nextM, nextD);
  }

  // yearly
  const nextY = curr.year + step;
  const nextM = anchor.month;
  const nextD = Math.min(anchor.day, daysInMonth(nextY, nextM));
  return formatYMD(nextY, nextM, nextD);
}

/**
 * Computes the next scheduled due date after consuming an occurrence.
 * When `nextOverrideDate` shifts a single occurrence past one or more regular slots,
 * advances past `consumedEffectiveDate` using closed-form jumps so no double-charge occurs.
 */
export function computeNextDueDate(
  nextDueDate: string,
  anchorDate: string,
  frequency: RecurringFrequency,
  intervalCount: number,
  nextOverrideDate: string | null | undefined,
  consumedEffectiveDate: string
): string {
  const step = Math.max(1, Math.floor(intervalCount || 1));
  let nextDue = advanceRecurringDate(nextDueDate, anchorDate, frequency, step);

  if (!nextOverrideDate || nextDue > consumedEffectiveDate) {
    return nextDue;
  }

  // Fast jump for large daily/weekly overrides so we never hit a small iteration cap
  if (frequency === 'daily' || frequency === 'weekly') {
    const strideDays = frequency === 'daily' ? step : step * 7;
    const nextObj = parseYMD(nextDue);
    const targetObj = parseYMD(consumedEffectiveDate);
    const diffMs =
      Date.UTC(targetObj.year, targetObj.month - 1, targetObj.day) -
      Date.UTC(nextObj.year, nextObj.month - 1, nextObj.day);
    if (diffMs >= 0) {
      const diffDays = Math.floor(diffMs / 86_400_000);
      const jumps = Math.floor(diffDays / strideDays) + 1;
      nextDue = addCalendarDays(nextDue, jumps * strideDays);
    }
    return nextDue;
  }

  let guard = 0;
  while (nextDue <= consumedEffectiveDate && guard < 10_000) {
    nextDue = advanceRecurringDate(nextDue, anchorDate, frequency, step);
    guard += 1;
  }
  return nextDue;
}

/**
 * Checks whether a recurring rule's effective next occurrence is due as of right now:
 * - Past dates (< today): due immediately.
 * - Future dates (> today): not due yet.
 * - Today (=== today):
 *   - If `scheduledTime` is null/empty: due the entire day (from 00:00:00).
 *   - If `scheduledTime` is set: due only when local time >= `scheduledTime`.
 */
export function isRecurringOccurrenceDueNow(
  effectiveDate: string,
  scheduledTime?: string | null,
  endDate?: string | null,
  todayStr = getCurrentDateString(),
  nowTimeStr = getCurrentTimeString()
): boolean {
  if (endDate && effectiveDate > endDate) {
    return false;
  }
  if (effectiveDate > todayStr) {
    return false;
  }
  if (effectiveDate < todayStr) {
    return true;
  }
  if (!scheduledTime || !scheduledTime.trim()) {
    return true;
  }
  const normalizedSched = normalizeTimeString(scheduledTime);
  return nowTimeStr >= normalizedSched;
}

export function formatRecurrenceSummary(
  rule: Pick<RecurringTransaction, 'frequency' | 'interval_count' | 'scheduled_time'>
): string {
  const count = rule.interval_count || 1;
  const unitMap: Record<RecurringFrequency, [string, string]> = {
    daily: ['day', 'days'],
    weekly: ['week', 'weeks'],
    monthly: ['month', 'months'],
    yearly: ['year', 'years'],
  };
  const [singular, plural] = unitMap[rule.frequency] || ['month', 'months'];
  const freqLabel = count === 1 ? `Every ${singular}` : `Every ${count} ${plural}`;
  const timeLabel = rule.scheduled_time
    ? `at ${rule.scheduled_time.slice(0, 5)}`
    : 'all day';
  return `${freqLabel} • ${timeLabel}`;
}
