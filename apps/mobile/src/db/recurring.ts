import { getDatabase, generateUUID } from './sqlite';
import { RecurringFrequency, RecurringTransaction, TransactionType } from './types';
import { getDefaultCategory } from './categories';
import { getAccount, getLastActiveAccount, validateTransferAccounts } from './accounts';
import {
  getCurrentDateString,
  getSystemTimezoneString,
  isValidTimezoneOffset,
  isValidYmd,
  normalizeTimeString,
} from '@/utils/datetime';
import {
  addCalendarDays,
  advanceRecurringDate,
  isRecurringOccurrenceDueNow,
  formatRecurrenceSummary,
} from './recurring-schedule';
import {
  RECURRING_SELECT_SQL,
  RecurringDbRow,
  mapRecurringRow,
  getRecurringTransactionById,
  processAutoSubmitRecurring,
  listPendingApprovalRecurring,
  approveRecurringOccurrence,
  skipRecurringOccurrence,
  restoreRecurringScheduleSnapshot,
  shiftNextAndKeepSchedule,
  shiftNextAndAlterSchedule,
  type RecurringScheduleSnapshot,
} from './recurring-runner';

export {
  addCalendarDays,
  advanceRecurringDate,
  isRecurringOccurrenceDueNow,
  formatRecurrenceSummary,
  processAutoSubmitRecurring,
  listPendingApprovalRecurring,
  approveRecurringOccurrence,
  skipRecurringOccurrence,
  restoreRecurringScheduleSnapshot,
  shiftNextAndKeepSchedule,
  shiftNextAndAlterSchedule,
  type RecurringScheduleSnapshot,
};

export function getRecurringTransaction(id: string): RecurringTransaction | null {
  return getRecurringTransactionById(id);
}

export function listRecurringTransactions(includeInactive = false): RecurringTransaction[] {
  const db = getDatabase();
  const rows = db.getAllSync<RecurringDbRow>(
    `${RECURRING_SELECT_SQL}
     ${includeInactive ? '' : 'WHERE r.active = 1'}
     ORDER BY COALESCE(r.next_override_date, r.next_due_date) ASC, r.created_at DESC;`
  );
  return rows.map(mapRecurringRow);
}

export function listRecurringSeriesHistory(seriesId: string): RecurringTransaction[] {
  const db = getDatabase();
  const rows = db.getAllSync<RecurringDbRow>(
    `${RECURRING_SELECT_SQL}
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
    const targetAcc = validateTransferAccounts(account, data.toAccountId);
    toAccountId = targetAcc.id;
    categoryId = null;
  } else if (!categoryId) {
    const defCat = getDefaultCategory(type);
    categoryId = defCat ? defCat.id : null;
  }

  const startDate =
    data.startDate && isValidYmd(data.startDate)
      ? data.startDate.trim()
      : getCurrentDateString();
  const scheduledTime =
    data.scheduledTime && data.scheduledTime.trim()
      ? normalizeTimeString(data.scheduledTime)
      : null;
  const tz =
    data.timezone && isValidTimezoneOffset(data.timezone)
      ? data.timezone.trim()
      : getSystemTimezoneString();
  const intervalCount = Math.max(1, Math.floor(data.intervalCount || 1));
  const endDate =
    data.endDate && isValidYmd(data.endDate) ? data.endDate.trim() : null;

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
    validateTransferAccounts(nextAccount, nextToAccountId);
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
      ? data.timezone && isValidTimezoneOffset(data.timezone)
        ? data.timezone.trim()
        : getSystemTimezoneString()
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
