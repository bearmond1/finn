import { getDatabase, generateUUID } from './sqlite';
import {
  RecurringFrequency,
  RecurringTransaction,
  Transaction,
  TransactionType,
} from './types';
import { getDefaultCategory } from './categories';
import {
  createTransaction,
  getAccount,
  getCurrentDateString,
  getCurrentTimeString,
  getLastActiveAccount,
  getSystemTimezoneString,
  normalizeTimeString,
} from './repo';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseYMD(dateStr: string): { y: number; m: number; d: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    const now = new Date();
    return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
  }
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function formatYMD(y: number, m: number, d: number): string {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function addCalendarDays(dateStr: string, deltaDays: number): string {
  const { y, m, d } = parseYMD(dateStr);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return formatYMD(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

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
    const totalMonths = (curr.y * 12 + (curr.m - 1)) + step;
    const nextY = Math.floor(totalMonths / 12);
    const nextM = (totalMonths % 12) + 1;
    const nextD = Math.min(anchor.d, daysInMonth(nextY, nextM));
    return formatYMD(nextY, nextM, nextD);
  }

  // yearly
  const nextY = curr.y + step;
  const nextM = anchor.m;
  const nextD = Math.min(anchor.d, daysInMonth(nextY, nextM));
  return formatYMD(nextY, nextM, nextD);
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
  // effectiveDate === todayStr
  if (!scheduledTime || !scheduledTime.trim()) {
    return true;
  }
  const normalizedSched = normalizeTimeString(scheduledTime);
  return nowTimeStr >= normalizedSched;
}

function mapRecurringRow(row: any): RecurringTransaction {
  const nextDue = String(row.next_due_date);
  const overrideDate = row.next_override_date ? String(row.next_override_date) : null;
  return {
    ...row,
    amount: Number(row.amount),
    interval_count: Math.max(1, Number(row.interval_count || 1)),
    auto_submit: Boolean(row.auto_submit),
    active: Boolean(row.active),
    next_due_date: nextDue,
    next_override_date: overrideDate,
    effective_next_date: overrideDate || nextDue,
  };
}

export function getRecurringTransaction(id: string): RecurringTransaction | null {
  const db = getDatabase();
  const row = db.getFirstSync<any>(
    `SELECT
       r.*,
       a.name as account_name,
       a.icon as account_icon,
       ta.name as to_account_name,
       c.name as category_name,
       c.icon as category_icon
     FROM recurring_transactions r
     LEFT JOIN accounts a ON r.account_id = a.id
     LEFT JOIN accounts ta ON r.to_account_id = ta.id
     LEFT JOIN categories c ON r.category_id = c.id
     WHERE r.id = ?;`,
    [id]
  );
  if (!row) return null;
  return mapRecurringRow(row);
}

export function listRecurringTransactions(includeInactive = false): RecurringTransaction[] {
  const db = getDatabase();
  const rows = db.getAllSync<any>(
    `SELECT
       r.*,
       a.name as account_name,
       a.icon as account_icon,
       ta.name as to_account_name,
       c.name as category_name,
       c.icon as category_icon
     FROM recurring_transactions r
     LEFT JOIN accounts a ON r.account_id = a.id
     LEFT JOIN accounts ta ON r.to_account_id = ta.id
     LEFT JOIN categories c ON r.category_id = c.id
     ${includeInactive ? '' : 'WHERE r.active = 1'}
     ORDER BY COALESCE(r.next_override_date, r.next_due_date) ASC, r.created_at DESC;`
  );
  return rows.map(mapRecurringRow);
}

export function listRecurringSeriesHistory(seriesId: string): RecurringTransaction[] {
  const db = getDatabase();
  const rows = db.getAllSync<any>(
    `SELECT
       r.*,
       a.name as account_name,
       a.icon as account_icon,
       ta.name as to_account_name,
       c.name as category_name,
       c.icon as category_icon
     FROM recurring_transactions r
     LEFT JOIN accounts a ON r.account_id = a.id
     LEFT JOIN accounts ta ON r.to_account_id = ta.id
     LEFT JOIN categories c ON r.category_id = c.id
     WHERE r.series_id = ?
     ORDER BY r.created_at DESC;`,
    [seriesId]
  );
  return rows.map(mapRecurringRow);
}

export function createRecurringTransaction(data: {
  amount: number;
  type?: TransactionType;
  accountId?: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  payee?: string | null;
  note?: string | null;
  frequency: RecurringFrequency;
  intervalCount?: number;
  startDate?: string;
  scheduledTime?: string | null;
  timezone?: string | null;
  endDate?: string | null;
  autoSubmit?: boolean;
}): RecurringTransaction {
  const db = getDatabase();
  const type: TransactionType = data.type || 'expense';

  if (!Number.isFinite(data.amount) || data.amount <= 0) {
    throw new Error('Amount must be a positive number.');
  }

  const account = data.accountId ? getAccount(data.accountId) : getLastActiveAccount();
  if (!account) {
    throw new Error('No active account found. Please create an account first.');
  }

  let toAccountId: string | null = null;
  let categoryId: string | null = data.categoryId || null;

  if (type === 'transfer') {
    if (!data.toAccountId) {
      throw new Error('Select a destination account for recurring transfer.');
    }
    if (data.toAccountId === account.id) {
      throw new Error('Source and destination accounts must be different.');
    }
    const targetAcc = getAccount(data.toAccountId);
    if (!targetAcc) {
      throw new Error('Destination account not found.');
    }
    if (targetAcc.currency !== account.currency) {
      throw new Error('Transfers must be between accounts with the same currency.');
    }
    toAccountId = targetAcc.id;
    categoryId = null;
  } else if (!categoryId) {
    const defCat = getDefaultCategory(type);
    categoryId = defCat ? defCat.id : null;
  }

  const startDate =
    data.startDate && /^\d{4}-\d{2}-\d{2}$/.test(data.startDate.trim())
      ? data.startDate.trim()
      : getCurrentDateString();
  const scheduledTime =
    data.scheduledTime && data.scheduledTime.trim()
      ? normalizeTimeString(data.scheduledTime)
      : null;
  const tz =
    data.timezone && /^[+-]\d{2}:\d{2}$/.test(data.timezone.trim())
      ? data.timezone.trim()
      : getSystemTimezoneString();
  const intervalCount = Math.max(1, Math.floor(data.intervalCount || 1));
  const endDate =
    data.endDate && /^\d{4}-\d{2}-\d{2}$/.test(data.endDate.trim())
      ? data.endDate.trim()
      : null;

  const id = generateUUID();
  const seriesId = generateUUID();
  const now = new Date().toISOString();

  db.runSync(
    `INSERT INTO recurring_transactions (
      id, series_id, type, amount, currency, account_id, to_account_id, category_id,
      payee, note, frequency, interval_count, anchor_date, scheduled_time, timezone,
      end_date, next_due_date, next_override_date, auto_submit, active, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?);`,
    [
      id,
      seriesId,
      type,
      data.amount,
      account.currency,
      account.id,
      toAccountId,
      categoryId,
      data.payee ? data.payee.trim() : null,
      data.note ? data.note.trim() : null,
      data.frequency,
      intervalCount,
      startDate,
      scheduledTime,
      tz,
      endDate,
      startDate,
      data.autoSubmit ? 1 : 0,
      now,
      now,
    ]
  );

  // Immediately process in case autoSubmit=true and startDate/time is already due
  if (data.autoSubmit) {
    processAutoSubmitRecurring();
  }

  return getRecurringTransaction(id)!;
}

export function updateRecurringTransaction(
  id: string,
  data: {
    amount?: number;
    type?: TransactionType;
    accountId?: string;
    toAccountId?: string | null;
    categoryId?: string | null;
    payee?: string | null;
    note?: string | null;
    frequency?: RecurringFrequency;
    intervalCount?: number;
    scheduledTime?: string | null;
    timezone?: string | null;
    autoSubmit?: boolean;
    active?: boolean;
  }
): RecurringTransaction {
  const db = getDatabase();
  const existing = getRecurringTransaction(id);
  if (!existing) {
    throw new Error('Recurring transaction not found.');
  }

  const nextType: TransactionType = data.type ?? existing.type;
  const nextAccountId = data.accountId ?? existing.account_id;
  const nextAccount = getAccount(nextAccountId);
  if (!nextAccount) {
    throw new Error('Account not found.');
  }

  const nextAmount = data.amount !== undefined ? data.amount : existing.amount;
  if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
    throw new Error('Amount must be a positive number.');
  }

  let nextToAccountId: string | null =
    data.toAccountId !== undefined ? data.toAccountId : existing.to_account_id || null;
  let nextCategoryId: string | null =
    data.categoryId !== undefined ? data.categoryId : existing.category_id || null;

  if (nextType === 'transfer') {
    if (!nextToAccountId) {
      throw new Error('Select a destination account for recurring transfer.');
    }
    if (nextToAccountId === nextAccount.id) {
      throw new Error('Source and destination accounts must be different.');
    }
    const target = getAccount(nextToAccountId);
    if (!target || target.currency !== nextAccount.currency) {
      throw new Error('Transfers must be between accounts with the same currency.');
    }
    nextCategoryId = null;
  } else {
    nextToAccountId = null;
    if (!nextCategoryId) {
      const defCat = getDefaultCategory(nextType);
      nextCategoryId = defCat ? defCat.id : null;
    }
  }

  const nextFrequency = data.frequency ?? existing.frequency;
  const nextInterval =
    data.intervalCount !== undefined
      ? Math.max(1, Math.floor(data.intervalCount || 1))
      : existing.interval_count;
  const nextScheduledTime =
    data.scheduledTime !== undefined
      ? data.scheduledTime && data.scheduledTime.trim()
        ? normalizeTimeString(data.scheduledTime)
        : null
      : existing.scheduled_time || null;
  const nextTz =
    data.timezone !== undefined
      ? data.timezone || getSystemTimezoneString()
      : existing.timezone || getSystemTimezoneString();
  const nextAutoSubmit = data.autoSubmit !== undefined ? data.autoSubmit : existing.auto_submit;
  const nextActive = data.active !== undefined ? data.active : existing.active;
  const nextPayee =
    data.payee !== undefined ? (data.payee ? data.payee.trim() : null) : existing.payee || null;
  const nextNote =
    data.note !== undefined ? (data.note ? data.note.trim() : null) : existing.note || null;

  const now = new Date().toISOString();

  db.runSync(
    `UPDATE recurring_transactions
     SET type = ?, amount = ?, currency = ?, account_id = ?, to_account_id = ?, category_id = ?,
         payee = ?, note = ?, frequency = ?, interval_count = ?, scheduled_time = ?, timezone = ?,
         auto_submit = ?, active = ?, updated_at = ?
     WHERE id = ?;`,
    [
      nextType,
      nextAmount,
      nextAccount.currency,
      nextAccount.id,
      nextToAccountId,
      nextCategoryId,
      nextPayee,
      nextNote,
      nextFrequency,
      nextInterval,
      nextScheduledTime,
      nextTz,
      nextAutoSubmit ? 1 : 0,
      nextActive ? 1 : 0,
      now,
      id,
    ]
  );

  if (nextAutoSubmit && nextActive) {
    processAutoSubmitRecurring();
  }

  return getRecurringTransaction(id)!;
}

export function deleteRecurringTransaction(id: string): void {
  const db = getDatabase();
  db.runSync('DELETE FROM recurring_transactions WHERE id = ?;', [id]);
}

function advanceRuleAfterOccurrence(rule: RecurringTransaction): void {
  const db = getDatabase();
  const consumedEffectiveDate = rule.effective_next_date;
  let nextDue = advanceRecurringDate(
    rule.next_due_date,
    rule.anchor_date,
    rule.frequency,
    rule.interval_count
  );

  // If next_override_date pushed this single payment past one or more regular slots,
  // advance nextDue past the consumed override date so the user isn't double-charged,
  // while keeping the original anchor cadence intact.
  let guard = 0;
  while (rule.next_override_date && nextDue <= consumedEffectiveDate && guard < 400) {
    nextDue = advanceRecurringDate(
      nextDue,
      rule.anchor_date,
      rule.frequency,
      rule.interval_count
    );
    guard += 1;
  }

  const stillActive = !rule.end_date || nextDue <= rule.end_date;
  const now = new Date().toISOString();

  db.runSync(
    `UPDATE recurring_transactions
     SET next_due_date = ?, next_override_date = NULL, active = ?, updated_at = ?
     WHERE id = ?;`,
    [nextDue, stillActive ? 1 : 0, now, rule.id]
  );
}

function recordTransactionForRule(rule: RecurringTransaction, effectiveDate: string): Transaction {
  // If time is specified on recurring rule, record with that exact scheduled time;
  // without time, record on effectiveDate using current wall-clock time.
  const recordTime =
    rule.scheduled_time && rule.scheduled_time.trim()
      ? normalizeTimeString(rule.scheduled_time)
      : getCurrentTimeString();
  const recordTz = rule.timezone || getSystemTimezoneString();

  return createTransaction({
    amount: rule.amount,
    type: rule.type,
    accountId: rule.account_id,
    toAccountId: rule.type === 'transfer' ? rule.to_account_id : null,
    categoryId: rule.type === 'transfer' ? null : rule.category_id,
    date: effectiveDate,
    time: recordTime,
    timezone: recordTz,
    payee: rule.payee || null,
    note: rule.note || null,
    tags: ['recurring'],
    recurringId: rule.id,
  });
}

/**
 * Processes all active `auto_submit = 1` recurring rules whose effective due date
 * (and optional scheduled_time) has arrived. Returns number of created transactions.
 */
export function processAutoSubmitRecurring(): number {
  const db = getDatabase();
  const todayStr = getCurrentDateString();
  const nowTimeStr = getCurrentTimeString();

  const rows = db.getAllSync<any>(
    'SELECT * FROM recurring_transactions WHERE active = 1 AND auto_submit = 1;'
  );

  let createdCount = 0;

  for (const raw of rows) {
    let rule = mapRecurringRow(raw);
    let safetyCounter = 0;

    while (rule.active && safetyCounter < 366) {
      if (rule.end_date && rule.effective_next_date > rule.end_date) {
        db.runSync(
          'UPDATE recurring_transactions SET active = 0, updated_at = ? WHERE id = ?;',
          [new Date().toISOString(), rule.id]
        );
        break;
      }

      const due = isRecurringOccurrenceDueNow(
        rule.effective_next_date,
        rule.scheduled_time,
        rule.end_date,
        todayStr,
        nowTimeStr
      );
      if (!due) {
        break;
      }

      recordTransactionForRule(rule, rule.effective_next_date);
      advanceRuleAfterOccurrence(rule);
      createdCount += 1;
      safetyCounter += 1;

      const refreshed = getRecurringTransaction(rule.id);
      if (!refreshed) break;
      rule = refreshed;
    }
  }

  return createdCount;
}

/**
 * Lists all active `auto_submit = 0` (requires approval) recurring transactions
 * waiting for approval right now:
 * - If scheduled_time is set, appears only once that time arrives on due date (or if overdue from past day).
 * - If scheduled_time is null, waits for approval the entire due day (or if overdue from past day).
 */
export function listPendingApprovalRecurring(): RecurringTransaction[] {
  const todayStr = getCurrentDateString();
  const nowTimeStr = getCurrentTimeString();
  const active = listRecurringTransactions(false);

  return active.filter(
    (rule) =>
      !rule.auto_submit &&
      isRecurringOccurrenceDueNow(
        rule.effective_next_date,
        rule.scheduled_time,
        rule.end_date,
        todayStr,
        nowTimeStr
      )
  );
}

/**
 * Approves the due occurrence of a recurring transaction, creating the actual
 * transaction record (with scheduled_time if specified) and advancing schedule.
 */
export function approveRecurringOccurrence(id: string): Transaction {
  const rule = getRecurringTransaction(id);
  if (!rule) {
    throw new Error('Recurring transaction not found.');
  }
  const txn = recordTransactionForRule(rule, rule.effective_next_date);
  advanceRuleAfterOccurrence(rule);
  return txn;
}

/**
 * Skips only the current due occurrence and advances to the next scheduled date.
 */
export function skipRecurringOccurrence(id: string): RecurringTransaction | null {
  const rule = getRecurringTransaction(id);
  if (!rule) {
    throw new Error('Recurring transaction not found.');
  }
  advanceRuleAfterOccurrence(rule);
  return getRecurringTransaction(id);
}

/**
 * "Shift next payment & keep schedule":
 * Overrides ONLY the next occurrence date (`next_override_date`) while keeping
 * `anchor_date` and subsequent cadence untouched.
 */
export function shiftNextAndKeepSchedule(id: string, newDateStr: string): RecurringTransaction {
  const db = getDatabase();
  const existing = getRecurringTransaction(id);
  if (!existing) {
    throw new Error('Recurring transaction not found.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newDateStr.trim())) {
    throw new Error('Select a valid YYYY-MM-DD date.');
  }
  const cleanDate = newDateStr.trim();
  const overrideVal = cleanDate === existing.next_due_date ? null : cleanDate;
  const now = new Date().toISOString();

  db.runSync(
    `UPDATE recurring_transactions
     SET next_override_date = ?, updated_at = ?
     WHERE id = ?;`,
    [overrideVal, now, id]
  );

  if (existing.auto_submit && existing.active) {
    processAutoSubmitRecurring();
  }

  return getRecurringTransaction(id)!;
}

/**
 * "Shift next payment to & alter schedule":
 * Internally sets `end_date` (day before `newDateStr`) and `active = 0` on the
 * previous schedule record, and inserts a new schedule record linked by `series_id`
 * anchored to `newDateStr` so all future payments follow the altered schedule
 * without manual recreation by the user.
 */
export function shiftNextAndAlterSchedule(id: string, newDateStr: string): RecurringTransaction {
  const db = getDatabase();
  const existing = getRecurringTransaction(id);
  if (!existing) {
    throw new Error('Recurring transaction not found.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newDateStr.trim())) {
    throw new Error('Select a valid YYYY-MM-DD date.');
  }

  const cleanDate = newDateStr.trim();
  const prevEndDate = addCalendarDays(cleanDate, -1);
  const newId = generateUUID();
  const now = new Date().toISOString();
  const carryEndDate =
    existing.end_date && existing.end_date >= cleanDate ? existing.end_date : null;

  db.withTransactionSync(() => {
    db.runSync(
      `UPDATE recurring_transactions
       SET end_date = ?, active = 0, updated_at = ?
       WHERE id = ?;`,
      [prevEndDate, now, existing.id]
    );

    db.runSync(
      `INSERT INTO recurring_transactions (
        id, series_id, type, amount, currency, account_id, to_account_id, category_id,
        payee, note, frequency, interval_count, anchor_date, scheduled_time, timezone,
        end_date, next_due_date, next_override_date, auto_submit, active, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?);`,
      [
        newId,
        existing.series_id,
        existing.type,
        existing.amount,
        existing.currency,
        existing.account_id,
        existing.to_account_id || null,
        existing.category_id || null,
        existing.payee || null,
        existing.note || null,
        existing.frequency,
        existing.interval_count,
        cleanDate,
        existing.scheduled_time || null,
        existing.timezone || getSystemTimezoneString(),
        carryEndDate,
        cleanDate,
        existing.auto_submit ? 1 : 0,
        now,
        now,
      ]
    );
  });

  if (existing.auto_submit) {
    processAutoSubmitRecurring();
  }

  return getRecurringTransaction(newId)!;
}

export function formatRecurrenceSummary(rule: RecurringTransaction): string {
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
