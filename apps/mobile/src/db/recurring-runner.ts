import { getDatabase, generateUUID } from './sqlite';
import { RecurringFrequency, RecurringTransaction, Transaction, TransactionType } from './types';
import { createTransaction } from './transactions';
import {
  addCalendarDays,
  computeNextDueDate,
  isRecurringOccurrenceDueNow,
} from './recurring-schedule';
import {
  getCurrentDateString,
  getCurrentTimeString,
  getSystemTimezoneString,
  isValidYmd,
  normalizeTimeString,
} from '@/utils/datetime';

export interface RecurringDbRow {
  id: string;
  series_id: string;
  type: TransactionType;
  amount: number;
  currency: string;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  payee: string | null;
  note: string | null;
  frequency: RecurringFrequency;
  interval_count: number;
  anchor_date: string;
  scheduled_time: string | null;
  timezone: string | null;
  end_date: string | null;
  next_due_date: string;
  next_override_date: string | null;
  auto_submit: number;
  active: number;
  created_at: string;
  updated_at: string;
  account_name?: string | null;
  account_icon?: string | null;
  to_account_name?: string | null;
  category_name?: string | null;
  category_icon?: string | null;
}

export const RECURRING_SELECT_SQL = `
  SELECT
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
`;

export function mapRecurringRow(row: RecurringDbRow): RecurringTransaction {
  const nextDue = String(row.next_due_date);
  const overrideDate = row.next_override_date ? String(row.next_override_date) : null;
  return {
    ...row,
    account_name: row.account_name ?? undefined,
    account_icon: row.account_icon ?? undefined,
    to_account_name: row.to_account_name ?? undefined,
    category_name: row.category_name ?? undefined,
    category_icon: row.category_icon ?? undefined,
    amount: Number(row.amount),
    interval_count: Math.max(1, Number(row.interval_count || 1)),
    auto_submit: Boolean(row.auto_submit),
    active: Boolean(row.active),
    next_due_date: nextDue,
    next_override_date: overrideDate,
    effective_next_date: overrideDate || nextDue,
  };
}

export function getRecurringTransactionById(id: string): RecurringTransaction | null {
  const db = getDatabase();
  const row = db.getFirstSync<RecurringDbRow>(`${RECURRING_SELECT_SQL} WHERE r.id = ?;`, [id]);
  if (!row) return null;
  return mapRecurringRow(row);
}

function advanceRuleAfterOccurrence(
  rule: RecurringTransaction
): { nextDue: string; stillActive: boolean } {
  const db = getDatabase();
  const nextDue = computeNextDueDate(
    rule.next_due_date,
    rule.anchor_date,
    rule.frequency,
    rule.interval_count,
    rule.next_override_date,
    rule.effective_next_date
  );
  const stillActive = !rule.end_date || nextDue <= rule.end_date;
  const now = new Date().toISOString();

  db.runSync(
    `UPDATE recurring_transactions
     SET next_due_date = ?, next_override_date = NULL, active = ?, updated_at = ?
     WHERE id = ?;`,
    [nextDue, stillActive ? 1 : 0, now, rule.id]
  );

  return { nextDue, stillActive };
}

function recordTransactionForRule(rule: RecurringTransaction, effectiveDate: string): Transaction {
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

  const rows = db.getAllSync<RecurringDbRow>(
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

      let nextState: { nextDue: string; stillActive: boolean } = {
        nextDue: rule.next_due_date,
        stillActive: rule.active,
      };
      db.withTransactionSync(() => {
        recordTransactionForRule(rule, rule.effective_next_date);
        nextState = advanceRuleAfterOccurrence(rule);
      });

      createdCount += 1;
      safetyCounter += 1;
      rule = {
        ...rule,
        next_due_date: nextState.nextDue,
        next_override_date: null,
        effective_next_date: nextState.nextDue,
        active: nextState.stillActive,
      };
    }
  }

  return createdCount;
}

export function listPendingApprovalRecurring(): RecurringTransaction[] {
  const db = getDatabase();
  const todayStr = getCurrentDateString();
  const nowTimeStr = getCurrentTimeString();
  const rows = db.getAllSync<RecurringDbRow>(
    `${RECURRING_SELECT_SQL}
     WHERE r.active = 1 AND r.auto_submit = 0
     ORDER BY COALESCE(r.next_override_date, r.next_due_date) ASC, r.created_at DESC;`
  );

  return rows
    .map(mapRecurringRow)
    .filter((rule) =>
      isRecurringOccurrenceDueNow(
        rule.effective_next_date,
        rule.scheduled_time,
        rule.end_date,
        todayStr,
        nowTimeStr
      )
    );
}

export function approveRecurringOccurrence(id: string): Transaction {
  const db = getDatabase();
  const rule = getRecurringTransactionById(id);
  if (!rule) {
    throw new Error('Recurring transaction not found.');
  }
  let txn!: Transaction;
  db.withTransactionSync(() => {
    txn = recordTransactionForRule(rule, rule.effective_next_date);
    advanceRuleAfterOccurrence(rule);
  });
  return txn;
}

export interface RecurringScheduleSnapshot {
  id: string;
  next_due_date: string;
  next_override_date: string | null;
  active: boolean;
}

export function skipRecurringOccurrence(id: string): RecurringTransaction | null {
  const rule = getRecurringTransactionById(id);
  if (!rule) {
    throw new Error('Recurring transaction not found.');
  }
  advanceRuleAfterOccurrence(rule);
  return getRecurringTransactionById(id);
}

export function restoreRecurringScheduleSnapshot(snap: RecurringScheduleSnapshot): void {
  const db = getDatabase();
  db.runSync(
    `UPDATE recurring_transactions
     SET next_due_date = ?, next_override_date = ?, active = ?, updated_at = ?
     WHERE id = ?;`,
    [
      snap.next_due_date,
      snap.next_override_date,
      snap.active ? 1 : 0,
      new Date().toISOString(),
      snap.id,
    ]
  );
}

export function shiftNextAndKeepSchedule(id: string, newDateStr: string): RecurringTransaction {
  const db = getDatabase();
  const existing = getRecurringTransactionById(id);
  if (!existing) {
    throw new Error('Recurring transaction not found.');
  }
  const cleanDate = newDateStr.trim();
  if (!isValidYmd(cleanDate)) {
    throw new Error('Select a valid YYYY-MM-DD date.');
  }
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

  return getRecurringTransactionById(id)!;
}

export function shiftNextAndAlterSchedule(id: string, newDateStr: string): RecurringTransaction {
  const db = getDatabase();
  const existing = getRecurringTransactionById(id);
  if (!existing) {
    throw new Error('Recurring transaction not found.');
  }
  if (!existing.active) {
    throw new Error('Cannot alter an ended or inactive recurring schedule.');
  }
  const cleanDate = newDateStr.trim();
  if (!isValidYmd(cleanDate)) {
    throw new Error('Select a valid YYYY-MM-DD date.');
  }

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

  return getRecurringTransactionById(newId)!;
}
