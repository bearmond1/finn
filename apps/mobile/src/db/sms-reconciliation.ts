import { getDatabase } from './sqlite';
import { Account, AccountBalanceWarning, Transaction } from './types';
import { getAccount, listAccounts } from './accounts';
import { createTransaction } from './transactions';
import { getAccountSmsBinding, listSmsBindings } from './sms-bindings';
import {
  MIN_BALANCE_ADJUSTMENT_DIFF,
  PendingSmsDeltaItem,
  computeEffectiveBalanceDiff,
} from './sms-reconciliation-math';
import { round2 } from '@/utils/format';

export function listAccountBalanceWarnings(accountId?: string): AccountBalanceWarning[] {
  const bindings = accountId
    ? (() => {
        const one = getAccountSmsBinding(accountId);
        return one ? [one] : [];
      })()
    : listSmsBindings();
  if (bindings.length === 0) return [];

  const db = getDatabase();
  const accMap = new Map<string, Account>();
  if (accountId) {
    const acc = getAccount(accountId);
    if (acc && !acc.archived) accMap.set(acc.id, acc);
  } else {
    for (const acc of listAccounts(false)) {
      accMap.set(acc.id, acc);
    }
  }

  const warnings: AccountBalanceWarning[] = [];
  for (const b of bindings) {
    const acc = accMap.get(b.account_id);
    if (!acc) continue;
    if (
      b.last_sms_balance == null ||
      !b.last_sms_balance_currency ||
      b.last_sms_balance_currency.toUpperCase() !== acc.currency.toUpperCase()
    ) {
      continue;
    }
    if (
      b.last_sms_balance_date_ms != null &&
      b.dismissed_balance_date_ms === b.last_sms_balance_date_ms
    ) {
      continue;
    }

    const appBal = round2(acc.balance ?? 0);
    const smsBal = round2(Number(b.last_sms_balance));
    if (Math.abs(round2(smsBal - appBal)) < MIN_BALANCE_ADJUSTMENT_DIFF) {
      continue;
    }

    const smsDateMs = Number(b.last_sms_balance_date_ms || 0);
    const pendingRows = db.getAllSync<{
      type: string;
      amount: number;
      sms_date_ms: number;
      is_possible_dup: number;
    }>(
      `SELECT
         s.type,
         s.amount,
         s.sms_date_ms,
         CASE WHEN s.duplicate_of_txn_id IS NOT NULL AND dt.id IS NOT NULL THEN 1 ELSE 0 END AS is_possible_dup
       FROM sms_suggestions s
       LEFT JOIN transactions dt ON s.duplicate_of_txn_id = dt.id AND dt.is_deleted = 0
       WHERE s.account_id = ? AND s.status = 'pending';`,
      [acc.id]
    );

    const pendingItems: PendingSmsDeltaItem[] = pendingRows.map((r) => ({
      signedDelta: r.type === 'income' ? Number(r.amount) : -Number(r.amount),
      smsDateMs: Number(r.sms_date_ms || 0),
      isPossibleDup: Boolean(r.is_possible_dup),
    }));

    const evaluation = computeEffectiveBalanceDiff(appBal, smsBal, pendingItems, smsDateMs);
    if (!evaluation) {
      continue;
    }

    warnings.push({
      account_id: acc.id,
      account_name: acc.name,
      account_icon: acc.icon || '💳',
      currency: acc.currency,
      app_balance: appBal,
      sms_balance: smsBal,
      diff: evaluation.effectiveDiff,
      pending_delta: evaluation.accountedPendingDelta,
      sms_date_ms: smsDateMs,
      sender_address: b.sender_address,
    });
  }
  return warnings;
}

export function applyOneTapBalanceAdjustment(accountId: string): Transaction | null {
  const warnings = listAccountBalanceWarnings(accountId);
  const w = warnings[0];
  if (!w || Math.abs(w.diff) < MIN_BALANCE_ADJUSTMENT_DIFF) return null;

  const isPositive = w.diff > 0;
  const pendingNote =
    w.pending_delta && Math.abs(w.pending_delta) >= 0.01
      ? ` (after pending SMS ${w.pending_delta > 0 ? '+' : ''}${w.pending_delta.toFixed(2)} ${w.currency})`
      : '';
  return createTransaction({
    accountId: w.account_id,
    type: isPositive ? 'income' : 'expense',
    amount: Math.abs(w.diff),
    payee: 'Balance Adjustment (SMS)',
    note: `Reconciled app balance (${w.app_balance.toFixed(2)} ${w.currency}) to ${w.sender_address} SMS balance (${w.sms_balance.toFixed(2)} ${w.currency})${pendingNote}`,
  });
}
