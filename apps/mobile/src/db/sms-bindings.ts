import { getDatabase } from './sqlite';
import { AccountSmsBinding } from './types';

export function getAccountSmsBinding(accountId: string): AccountSmsBinding | null {
  const db = getDatabase();
  const row = db.getFirstSync<AccountSmsBinding>(
    'SELECT * FROM account_sms_bindings WHERE account_id = ?;',
    [accountId]
  );
  return row || null;
}

export function listSmsBindings(): AccountSmsBinding[] {
  const db = getDatabase();
  return db.getAllSync<AccountSmsBinding>(
    'SELECT * FROM account_sms_bindings ORDER BY updated_at DESC;'
  );
}

export function bindAccountSmsThread(data: {
  accountId: string;
  threadId: string;
  senderAddress: string;
  minDateMs: number;
}): AccountSmsBinding {
  const db = getDatabase();
  const now = new Date().toISOString();
  const minDateMs = Math.max(0, Math.floor(data.minDateMs));

  db.withTransactionSync(() => {
    const prev = getAccountSmsBinding(data.accountId);
    if (
      prev &&
      prev.sender_address.trim().toUpperCase() !== data.senderAddress.trim().toUpperCase()
    ) {
      db.runSync(
        "DELETE FROM sms_suggestions WHERE account_id = ? AND status = 'pending';",
        [data.accountId]
      );
    }

    db.runSync(
      `INSERT INTO account_sms_bindings (
        account_id, thread_id, sender_address, min_date_ms,
        last_sms_balance, last_sms_balance_currency, last_sms_balance_date_ms, dismissed_balance_date_ms,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, NULL, NULL, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET
        thread_id = excluded.thread_id,
        sender_address = excluded.sender_address,
        min_date_ms = excluded.min_date_ms,
        last_sms_balance = NULL,
        last_sms_balance_currency = NULL,
        last_sms_balance_date_ms = NULL,
        dismissed_balance_date_ms = NULL,
        updated_at = excluded.updated_at;`,
      [
        data.accountId,
        data.threadId.trim(),
        data.senderAddress.trim(),
        minDateMs,
        now,
        now,
      ]
    );

    db.runSync(
      "DELETE FROM sms_suggestions WHERE account_id = ? AND status = 'pending' AND sms_date_ms < ?;",
      [data.accountId, minDateMs]
    );
  });

  return getAccountSmsBinding(data.accountId)!;
}

export function unbindAccountSmsThread(accountId: string): void {
  const db = getDatabase();
  db.withTransactionSync(() => {
    db.runSync('DELETE FROM account_sms_bindings WHERE account_id = ?;', [accountId]);
    db.runSync(
      "DELETE FROM sms_suggestions WHERE account_id = ? AND status = 'pending';",
      [accountId]
    );
  });
}

export function updateAccountSmsBalance(
  accountId: string,
  balance: number,
  currency: string,
  smsDateMs: number
): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.runSync(
    `UPDATE account_sms_bindings
     SET last_sms_balance = ?, last_sms_balance_currency = ?, last_sms_balance_date_ms = ?, updated_at = ?
     WHERE account_id = ?;`,
    [balance, currency.toUpperCase(), Math.floor(smsDateMs), now, accountId]
  );
}

export function dismissAccountBalanceWarning(accountId: string): void {
  const db = getDatabase();
  const binding = getAccountSmsBinding(accountId);
  if (!binding || !binding.last_sms_balance_date_ms) return;
  db.runSync(
    'UPDATE account_sms_bindings SET dismissed_balance_date_ms = ?, updated_at = ? WHERE account_id = ?;',
    [binding.last_sms_balance_date_ms, new Date().toISOString(), accountId]
  );
}
