import { listAccounts } from './accounts';
import { buildCategoryPathMap, isIncomeCategory } from './category-tree';
import {
  buildNormalizedImportPlan,
  EXPORT_SCHEMA_VERSION,
  serializeExportJson,
  serializeJoinedCsv,
  type ExportBundleJson,
  type ExportCategoryRecord,
  type JoinedExportTransactionRow,
  type NormalizedImportPlan,
} from './data-transfer-format';
import { backfillAndEnsureIncomeCategories, generateUUID, getDatabase } from './sqlite';
import type {
  Account,
  AccountType,
  Category,
  CategoryKind,
  ImportBackupCheckpoint,
  TransactionType,
} from './types';

export type ImportMode = 'merge' | 'overwrite';

export interface ExportResult {
  format: 'csv' | 'json';
  fileName: string;
  mimeType: string;
  content: string;
  transactionCount: number;
  accountCount: number;
  categoryCount: number;
}

export interface ImportPreview {
  format: 'csv' | 'json';
  mode: ImportMode;
  accountCount: number;
  categoryCount: number;
  transactionCount: number;
  skippedRows: number;
  warnings: string[];
}

export interface ImportExecutionResult extends ImportPreview {
  backupCheckpoint: ImportBackupCheckpoint | null;
}

export interface RollbackResult {
  checkpointId: string;
  checkpointLabel: string;
  accountsRestored: number;
  categoriesRestored: number;
  transactionsRestored: number;
}

interface RawBackupSnapshot {
  schema_version: string;
  created_at: string;
  accounts: Record<string, unknown>[];
  categories: Record<string, unknown>[];
  transactions: Record<string, unknown>[];
  recurring_transactions: Record<string, unknown>[];
  account_sms_bindings: Record<string, unknown>[];
  sms_suggestions: Record<string, unknown>[];
}

const MAX_STORED_CHECKPOINTS = 10;

function formatExportTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ]
    .join('')
    .replace(/^(\d{4})(\d{2})(\d{2})-/, '$1-$2-$3-');
}

function parseJsonStringArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item).trim()).filter(Boolean);
    }
  } catch {
    // ignore malformed tag JSON
  }
  return [];
}

function listAllCategoriesForTransfer(): Category[] {
  const db = getDatabase();
  const rows = db.getAllSync<{
    id: string;
    name: string;
    parent_id: string | null;
    icon: string | null;
    color: string | null;
    kind: string | null;
    is_system: number;
    archived: number;
    created_at: string;
    updated_at: string;
  }>('SELECT * FROM categories ORDER BY created_at ASC;');

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    parent_id: r.parent_id,
    icon: r.icon,
    color: r.color,
    kind: r.kind === 'income' || r.kind === 'expense' ? r.kind : null,
    is_system: Boolean(r.is_system),
    archived: Boolean(r.archived),
    created_at: r.created_at,
    updated_at: r.updated_at,
  }));
}

function ensureOtherExpenseCategory(): void {
  const db = getDatabase();
  const existing = db.getFirstSync<{ id: string }>(
    "SELECT id FROM categories WHERE LOWER(TRIM(name)) = 'other' AND archived = 0 LIMIT 1;"
  );
  if (!existing) {
    const now = new Date().toISOString();
    db.runSync(
      `INSERT INTO categories (id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at)
       VALUES (?, 'Other', NULL, '📦', '#9E9E9E', 'expense', 1, 0, ?, ?);`,
      [generateUUID(), now, now]
    );
  }
}

export function buildJoinedExportBundle(): ExportBundleJson {
  const db = getDatabase();
  const nowIso = new Date().toISOString();

  const accountsRaw = db.getAllSync<{
    id: string;
    name: string;
    type: AccountType;
    currency: string;
    initial_balance: number;
    color: string | null;
    icon: string | null;
    note: string | null;
    archived: number;
    created_at: string;
    updated_at: string;
  }>('SELECT * FROM accounts ORDER BY created_at ASC;');

  const categories = listAllCategoriesForTransfer();
  const catById = new Map(categories.map((c) => [c.id, c]));
  const pathMap = buildCategoryPathMap(categories);

  const exportCategories: ExportCategoryRecord[] = categories.map((c) => {
    const parent = c.parent_id ? catById.get(c.parent_id) : undefined;
    const kind: CategoryKind = isIncomeCategory(c, catById) ? 'income' : 'expense';
    return {
      id: c.id,
      name: c.name,
      parent_id: c.parent_id ?? null,
      parent_name: parent?.name ?? null,
      category_path: pathMap.get(c.id) ?? c.name,
      icon: c.icon ?? null,
      color: c.color ?? null,
      kind,
      is_system: c.is_system,
      archived: c.archived,
      created_at: c.created_at || nowIso,
      updated_at: c.updated_at || nowIso,
    };
  });

  const txnRows = db.getAllSync<{
    id: string;
    date: string;
    time: string | null;
    timezone: string | null;
    timestamp_unix: number;
    type: TransactionType;
    amount: number;
    currency: string;
    exchange_rate: number;
    converted_amount: number;
    account_id: string;
    account_name: string;
    account_type: AccountType;
    account_currency: string;
    account_initial_balance: number;
    account_icon: string | null;
    account_color: string | null;
    account_note: string | null;
    to_account_id: string | null;
    to_account_name: string | null;
    to_account_type: AccountType | null;
    to_account_currency: string | null;
    to_account_initial_balance: number | null;
    category_id: string | null;
    category_name: string | null;
    category_kind: string | null;
    category_icon: string | null;
    category_color: string | null;
    parent_category_id: string | null;
    parent_category_name: string | null;
    parent_category_icon: string | null;
    parent_category_color: string | null;
    payee: string | null;
    note: string | null;
    tags: string | null;
    location_name: string | null;
    latitude: number | null;
    longitude: number | null;
    recurring_id: string | null;
    recurring_frequency: string | null;
    recurring_interval: number | null;
    recurring_anchor_date: string | null;
    created_at: string;
    updated_at: string;
  }>(
    `SELECT
       t.id,
       t.date,
       t.time,
       t.timezone,
       t.timestamp_unix,
       t.type,
       t.amount,
       t.currency,
       t.exchange_rate,
       t.converted_amount,
       t.account_id,
       a.name AS account_name,
       a.type AS account_type,
       a.currency AS account_currency,
       a.initial_balance AS account_initial_balance,
       a.icon AS account_icon,
       a.color AS account_color,
       a.note AS account_note,
       t.to_account_id,
       ta.name AS to_account_name,
       ta.type AS to_account_type,
       ta.currency AS to_account_currency,
       ta.initial_balance AS to_account_initial_balance,
       t.category_id,
       c.name AS category_name,
       c.kind AS category_kind,
       c.icon AS category_icon,
       c.color AS category_color,
       pc.id AS parent_category_id,
       pc.name AS parent_category_name,
       pc.icon AS parent_category_icon,
       pc.color AS parent_category_color,
       t.payee,
       t.note,
       t.tags,
       t.location_name,
       t.latitude,
       t.longitude,
       t.recurring_id,
       r.frequency AS recurring_frequency,
       r.interval_count AS recurring_interval,
       r.anchor_date AS recurring_anchor_date,
       t.created_at,
       t.updated_at
     FROM transactions t
     INNER JOIN accounts a ON t.account_id = a.id
     LEFT JOIN accounts ta ON t.to_account_id = ta.id
     LEFT JOIN categories c ON t.category_id = c.id
     LEFT JOIN categories pc ON c.parent_id = pc.id
     LEFT JOIN recurring_transactions r ON t.recurring_id = r.id
     WHERE t.is_deleted = 0
     ORDER BY t.timestamp_unix DESC, t.created_at DESC;`
  );

  const exportTransactions: JoinedExportTransactionRow[] = txnRows.map((r) => {
    const catObj = r.category_id ? catById.get(r.category_id) : undefined;
    const resolvedKind: CategoryKind | null = catObj
      ? isIncomeCategory(catObj, catById)
        ? 'income'
        : 'expense'
      : r.category_kind === 'income' || r.category_kind === 'expense'
        ? r.category_kind
        : null;

    return {
      id: r.id,
      date: r.date,
      time: r.time,
      timezone: r.timezone,
      timestamp_unix: r.timestamp_unix,
      type: r.type,
      amount: r.amount,
      currency: r.currency,
      exchange_rate: r.exchange_rate,
      converted_amount: r.converted_amount,
      account_id: r.account_id,
      account_name: r.account_name,
      account_type: r.account_type,
      account_currency: r.account_currency,
      account_initial_balance: r.account_initial_balance,
      account_icon: r.account_icon,
      account_color: r.account_color,
      account_note: r.account_note,
      to_account_id: r.to_account_id,
      to_account_name: r.to_account_name,
      to_account_type: r.to_account_type,
      to_account_currency: r.to_account_currency,
      to_account_initial_balance: r.to_account_initial_balance,
      category_id: r.category_id,
      category_name: r.category_name,
      category_kind: resolvedKind,
      category_icon: r.category_icon,
      category_color: r.category_color,
      parent_category_id: r.parent_category_id,
      parent_category_name: r.parent_category_name,
      parent_category_icon: r.parent_category_icon,
      parent_category_color: r.parent_category_color,
      category_path: r.category_id ? (pathMap.get(r.category_id) ?? r.category_name) : null,
      payee: r.payee,
      note: r.note,
      tags: parseJsonStringArray(r.tags),
      location_name: r.location_name,
      latitude: r.latitude,
      longitude: r.longitude,
      recurring_id: r.recurring_id,
      recurring_frequency: r.recurring_frequency,
      recurring_interval: r.recurring_interval,
      recurring_anchor_date: r.recurring_anchor_date,
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
  });

  return {
    schema_version: EXPORT_SCHEMA_VERSION,
    exported_at: nowIso,
    accounts: accountsRaw.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      currency: a.currency,
      initial_balance: a.initial_balance,
      color: a.color,
      icon: a.icon,
      note: a.note,
      archived: Boolean(a.archived),
      created_at: a.created_at,
      updated_at: a.updated_at,
    })),
    categories: exportCategories,
    transactions: exportTransactions,
  };
}

export function exportTransactionsCsv(): ExportResult {
  const bundle = buildJoinedExportBundle();
  return {
    format: 'csv',
    fileName: `finn-export-${formatExportTimestamp()}.csv`,
    mimeType: 'text/csv',
    content: serializeJoinedCsv(bundle.transactions),
    transactionCount: bundle.transactions.length,
    accountCount: bundle.accounts.length,
    categoryCount: bundle.categories.length,
  };
}

export function exportTransactionsJson(): ExportResult {
  const bundle = buildJoinedExportBundle();
  return {
    format: 'json',
    fileName: `finn-export-${formatExportTimestamp()}.json`,
    mimeType: 'application/json',
    content: serializeExportJson(bundle),
    transactionCount: bundle.transactions.length,
    accountCount: bundle.accounts.length,
    categoryCount: bundle.categories.length,
  };
}

export function createBackupCheckpoint(
  label: string,
  reason = 'manual'
): ImportBackupCheckpoint {
  const db = getDatabase();
  const id = generateUUID();
  const createdAt = new Date().toISOString();

  const accounts = db.getAllSync<Record<string, unknown>>('SELECT * FROM accounts;');
  const categories = db.getAllSync<Record<string, unknown>>('SELECT * FROM categories;');
  const transactions = db.getAllSync<Record<string, unknown>>('SELECT * FROM transactions;');
  const recurring = db.getAllSync<Record<string, unknown>>(
    'SELECT * FROM recurring_transactions;'
  );
  const bindings = db.getAllSync<Record<string, unknown>>(
    'SELECT * FROM account_sms_bindings;'
  );
  const suggestions = db.getAllSync<Record<string, unknown>>('SELECT * FROM sms_suggestions;');

  const activeTxnCount = transactions.filter((t) => !t.is_deleted).length;

  const snapshot: RawBackupSnapshot = {
    schema_version: 'finn-mobile-backup-v1',
    created_at: createdAt,
    accounts,
    categories,
    transactions,
    recurring_transactions: recurring,
    account_sms_bindings: bindings,
    sms_suggestions: suggestions,
  };

  db.withTransactionSync(() => {
    db.runSync(
      `INSERT INTO import_backups (
         id, label, reason, accounts_count, categories_count, transactions_count, payload_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        id,
        label,
        reason,
        accounts.length,
        categories.length,
        activeTxnCount,
        JSON.stringify(snapshot),
        createdAt,
      ]
    );
    db.runSync(
      `DELETE FROM import_backups
       WHERE id NOT IN (
         SELECT id FROM import_backups ORDER BY created_at DESC LIMIT ?
       );`,
      [MAX_STORED_CHECKPOINTS]
    );
  });

  return {
    id,
    label,
    reason,
    accounts_count: accounts.length,
    categories_count: categories.length,
    transactions_count: activeTxnCount,
    created_at: createdAt,
  };
}

export function listBackupCheckpoints(): ImportBackupCheckpoint[] {
  const db = getDatabase();
  return db.getAllSync<ImportBackupCheckpoint>(
    `SELECT id, label, reason, accounts_count, categories_count, transactions_count, created_at
     FROM import_backups
     ORDER BY created_at DESC;`
  );
}

export function deleteBackupCheckpoint(id: string): void {
  const db = getDatabase();
  db.runSync('DELETE FROM import_backups WHERE id = ?;', [id]);
}

function buildPlanFromCurrentDb(rawText: string, mode: ImportMode): NormalizedImportPlan {
  const existingAccounts: Account[] = listAccounts(true);
  const existingCategories: Category[] = listAllCategoriesForTransfer();
  return buildNormalizedImportPlan({
    rawText,
    mode,
    existingAccounts,
    existingCategories,
    idGenerator: generateUUID,
  });
}

export function previewImportText(rawText: string, mode: ImportMode): ImportPreview {
  const plan = buildPlanFromCurrentDb(rawText, mode);
  return {
    format: plan.format,
    mode,
    accountCount: plan.accounts.length,
    categoryCount: plan.categories.length,
    transactionCount: plan.transactions.length,
    skippedRows: plan.skippedRows,
    warnings: plan.warnings,
  };
}

export function importTransactionsFromText(
  rawText: string,
  mode: ImportMode,
  sourceFileName?: string
): ImportExecutionResult {
  const db = getDatabase();
  const plan = buildPlanFromCurrentDb(rawText, mode);

  let backupCheckpoint: ImportBackupCheckpoint | null = null;
  if (mode === 'overwrite') {
    const src = sourceFileName ? sourceFileName.slice(0, 48) : plan.format.toUpperCase();
    backupCheckpoint = createBackupCheckpoint(
      `Before overwrite (${src})`,
      'pre_overwrite_import'
    );
  }

  const now = new Date().toISOString();

  db.withTransactionSync(() => {
    if (mode === 'overwrite') {
      const preservedRecurring = db.getAllSync<Record<string, unknown>>(
        'SELECT * FROM recurring_transactions;'
      );
      const preservedBindings = db.getAllSync<Record<string, unknown>>(
        'SELECT * FROM account_sms_bindings;'
      );

      db.execSync('DELETE FROM sms_suggestions;');
      db.execSync('DELETE FROM account_sms_bindings;');
      db.execSync('DELETE FROM recurring_transactions;');
      db.execSync('DELETE FROM transactions;');
      db.execSync('DELETE FROM categories;');
      db.execSync('DELETE FROM accounts;');

      const importedAccountIds = new Set<string>();
      for (const acc of plan.accounts) {
        importedAccountIds.add(acc.id);
        db.runSync(
          `INSERT INTO accounts (
             id, name, type, currency, initial_balance, color, icon, note, archived, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            acc.id,
            acc.name,
            acc.type,
            acc.currency,
            acc.initial_balance,
            acc.color,
            acc.icon,
            acc.note,
            acc.archived ? 1 : 0,
            acc.created_at,
            acc.updated_at,
          ]
        );
      }

      if (importedAccountIds.size === 0) {
        const fallbackId = generateUUID();
        importedAccountIds.add(fallbackId);
        db.runSync(
          `INSERT INTO accounts (
             id, name, type, currency, initial_balance, color, icon, note, archived, created_at, updated_at
           ) VALUES (?, 'Main Account', 'checking', 'USD', 0, '#2196F3', '💳', NULL, 0, ?, ?);`,
          [fallbackId, now, now]
        );
      }

      const importedCategoryIds = new Set<string>();
      for (const cat of plan.categories) {
        importedCategoryIds.add(cat.id);
        db.runSync(
          `INSERT INTO categories (
             id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            cat.id,
            cat.name,
            cat.parent_id,
            cat.icon,
            cat.color,
            cat.kind,
            cat.is_system ? 1 : 0,
            cat.archived ? 1 : 0,
            cat.created_at,
            cat.updated_at,
          ]
        );
      }

      ensureOtherExpenseCategory();
      backfillAndEnsureIncomeCategories(db);

      for (const txn of plan.transactions) {
        db.runSync(
          `INSERT INTO transactions (
             id, type, amount, currency, exchange_rate, converted_amount,
             account_id, to_account_id, category_id, date, time, timezone, timestamp_unix,
             payee, note, tags, attachments, location_name, latitude, longitude, recurring_id,
             created_at, updated_at, is_deleted
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 0);`,
          [
            txn.id,
            txn.type,
            txn.amount,
            txn.currency,
            txn.exchange_rate,
            txn.converted_amount,
            txn.account_id,
            txn.to_account_id,
            txn.category_id,
            txn.date,
            txn.time,
            txn.timezone,
            txn.timestamp_unix,
            txn.payee,
            txn.note,
            JSON.stringify(txn.tags),
            txn.location_name,
            txn.latitude,
            txn.longitude,
            txn.recurring_id,
            txn.created_at,
            txn.updated_at,
          ]
        );
      }

      // Re-attach recurring rules & SMS bindings whose accounts still exist after overwrite
      for (const rec of preservedRecurring) {
        const accId = String(rec.account_id || '');
        const toAccId = rec.to_account_id ? String(rec.to_account_id) : null;
        if (!importedAccountIds.has(accId)) continue;
        if (toAccId && !importedAccountIds.has(toAccId)) continue;
        const catId =
          rec.category_id && importedCategoryIds.has(String(rec.category_id))
            ? String(rec.category_id)
            : null;
        db.runSync(
          `INSERT INTO recurring_transactions (
             id, series_id, type, amount, currency, account_id, to_account_id, category_id,
             payee, note, frequency, interval_count, anchor_date, scheduled_time, timezone,
             end_date, next_due_date, next_override_date, auto_submit, active, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            rec.id as string,
            rec.series_id as string,
            rec.type as string,
            rec.amount as number,
            rec.currency as string,
            accId,
            toAccId,
            catId,
            (rec.payee as string | null) ?? null,
            (rec.note as string | null) ?? null,
            rec.frequency as string,
            rec.interval_count as number,
            rec.anchor_date as string,
            (rec.scheduled_time as string | null) ?? null,
            (rec.timezone as string | null) ?? null,
            (rec.end_date as string | null) ?? null,
            rec.next_due_date as string,
            (rec.next_override_date as string | null) ?? null,
            rec.auto_submit as number,
            rec.active as number,
            rec.created_at as string,
            rec.updated_at as string,
          ]
        );
      }

      for (const b of preservedBindings) {
        const accId = String(b.account_id || '');
        if (!importedAccountIds.has(accId)) continue;
        db.runSync(
          `INSERT INTO account_sms_bindings (
             account_id, thread_id, sender_address, min_date_ms,
             last_sms_balance, last_sms_balance_currency, last_sms_balance_date_ms,
             dismissed_balance_date_ms, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            accId,
            b.thread_id as string,
            b.sender_address as string,
            b.min_date_ms as number,
            (b.last_sms_balance as number | null) ?? null,
            (b.last_sms_balance_currency as string | null) ?? null,
            (b.last_sms_balance_date_ms as number | null) ?? null,
            (b.dismissed_balance_date_ms as number | null) ?? null,
            b.created_at as string,
            b.updated_at as string,
          ]
        );
      }
    } else {
      // Merge mode: upsert accounts, categories, and transactions
      for (const acc of plan.accounts) {
        db.runSync(
          `INSERT INTO accounts (
             id, name, type, currency, initial_balance, color, icon, note, archived, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             type = excluded.type,
             currency = excluded.currency,
             initial_balance = excluded.initial_balance,
             color = excluded.color,
             icon = excluded.icon,
             note = excluded.note,
             archived = excluded.archived,
             updated_at = excluded.updated_at;`,
          [
            acc.id,
            acc.name,
            acc.type,
            acc.currency,
            acc.initial_balance,
            acc.color,
            acc.icon,
            acc.note,
            acc.archived ? 1 : 0,
            acc.created_at,
            acc.updated_at,
          ]
        );
      }

      for (const cat of plan.categories) {
        db.runSync(
          `INSERT INTO categories (
             id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             parent_id = excluded.parent_id,
             icon = excluded.icon,
             color = excluded.color,
             kind = excluded.kind,
             archived = excluded.archived,
             updated_at = excluded.updated_at;`,
          [
            cat.id,
            cat.name,
            cat.parent_id,
            cat.icon,
            cat.color,
            cat.kind,
            cat.is_system ? 1 : 0,
            cat.archived ? 1 : 0,
            cat.created_at,
            cat.updated_at,
          ]
        );
      }

      ensureOtherExpenseCategory();
      backfillAndEnsureIncomeCategories(db);

      for (const txn of plan.transactions) {
        db.runSync(
          `INSERT INTO transactions (
             id, type, amount, currency, exchange_rate, converted_amount,
             account_id, to_account_id, category_id, date, time, timezone, timestamp_unix,
             payee, note, tags, attachments, location_name, latitude, longitude, recurring_id,
             created_at, updated_at, is_deleted
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 0)
           ON CONFLICT(id) DO UPDATE SET
             type = excluded.type,
             amount = excluded.amount,
             currency = excluded.currency,
             exchange_rate = excluded.exchange_rate,
             converted_amount = excluded.converted_amount,
             account_id = excluded.account_id,
             to_account_id = excluded.to_account_id,
             category_id = excluded.category_id,
             date = excluded.date,
             time = excluded.time,
             timezone = excluded.timezone,
             timestamp_unix = excluded.timestamp_unix,
             payee = excluded.payee,
             note = excluded.note,
             tags = excluded.tags,
             location_name = excluded.location_name,
             latitude = excluded.latitude,
             longitude = excluded.longitude,
             recurring_id = excluded.recurring_id,
             updated_at = excluded.updated_at,
             is_deleted = 0;`,
          [
            txn.id,
            txn.type,
            txn.amount,
            txn.currency,
            txn.exchange_rate,
            txn.converted_amount,
            txn.account_id,
            txn.to_account_id,
            txn.category_id,
            txn.date,
            txn.time,
            txn.timezone,
            txn.timestamp_unix,
            txn.payee,
            txn.note,
            JSON.stringify(txn.tags),
            txn.location_name,
            txn.latitude,
            txn.longitude,
            txn.recurring_id,
            txn.created_at,
            txn.updated_at,
          ]
        );
      }
    }
  });

  return {
    format: plan.format,
    mode,
    accountCount: plan.accounts.length,
    categoryCount: plan.categories.length,
    transactionCount: plan.transactions.length,
    skippedRows: plan.skippedRows,
    warnings: plan.warnings,
    backupCheckpoint,
  };
}

function topoSortRawCategories(
  rows: Record<string, unknown>[]
): Record<string, unknown>[] {
  const byId = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    byId.set(String(r.id), r);
  }
  const ordered: Record<string, unknown>[] = [];
  const placed = new Set<string>();
  const visiting = new Set<string>();

  const place = (row: Record<string, unknown>) => {
    const id = String(row.id);
    if (placed.has(id) || visiting.has(id)) return;
    visiting.add(id);
    const parentId = row.parent_id ? String(row.parent_id) : null;
    if (parentId && byId.has(parentId)) {
      place(byId.get(parentId)!);
    }
    visiting.delete(id);
    placed.add(id);
    ordered.push(row);
  };
  for (const r of rows) place(r);
  return ordered;
}

export function rollbackToBackupCheckpoint(backupId: string): RollbackResult {
  const db = getDatabase();
  const row = db.getFirstSync<{
    id: string;
    label: string;
    payload_json: string;
  }>('SELECT id, label, payload_json FROM import_backups WHERE id = ?;', [backupId]);

  if (!row) {
    throw new Error('Backup checkpoint not found.');
  }

  let snapshot: RawBackupSnapshot;
  try {
    snapshot = JSON.parse(row.payload_json) as RawBackupSnapshot;
  } catch {
    throw new Error('Backup checkpoint data is corrupted.');
  }

  const orderedCategories = topoSortRawCategories(snapshot.categories || []);
  const accounts = snapshot.accounts || [];
  const transactions = snapshot.transactions || [];
  const recurring = snapshot.recurring_transactions || [];
  const bindings = snapshot.account_sms_bindings || [];
  const suggestions = snapshot.sms_suggestions || [];

  db.withTransactionSync(() => {
    db.execSync('DELETE FROM sms_suggestions;');
    db.execSync('DELETE FROM account_sms_bindings;');
    db.execSync('DELETE FROM recurring_transactions;');
    db.execSync('DELETE FROM transactions;');
    db.execSync('DELETE FROM categories;');
    db.execSync('DELETE FROM accounts;');

    for (const acc of accounts) {
      db.runSync(
        `INSERT INTO accounts (
           id, name, type, currency, initial_balance, color, icon, note, archived, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          acc.id as string,
          acc.name as string,
          acc.type as string,
          acc.currency as string,
          Number(acc.initial_balance ?? 0),
          (acc.color as string | null) ?? null,
          (acc.icon as string | null) ?? null,
          (acc.note as string | null) ?? null,
          acc.archived ? 1 : 0,
          acc.created_at as string,
          acc.updated_at as string,
        ]
      );
    }

    for (const cat of orderedCategories) {
      db.runSync(
        `INSERT INTO categories (
           id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          cat.id as string,
          cat.name as string,
          (cat.parent_id as string | null) ?? null,
          (cat.icon as string | null) ?? null,
          (cat.color as string | null) ?? null,
          (cat.kind as string | null) ?? null,
          cat.is_system ? 1 : 0,
          cat.archived ? 1 : 0,
          cat.created_at as string,
          cat.updated_at as string,
        ]
      );
    }

    for (const txn of transactions) {
      db.runSync(
        `INSERT INTO transactions (
           id, type, amount, currency, exchange_rate, converted_amount,
           account_id, to_account_id, category_id, date, time, timezone, timestamp_unix,
           payee, note, tags, attachments, location_name, latitude, longitude, recurring_id,
           created_at, updated_at, is_deleted
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          txn.id as string,
          txn.type as string,
          Number(txn.amount),
          txn.currency as string,
          Number(txn.exchange_rate ?? 1.0),
          Number(txn.converted_amount ?? txn.amount),
          txn.account_id as string,
          (txn.to_account_id as string | null) ?? null,
          (txn.category_id as string | null) ?? null,
          txn.date as string,
          (txn.time as string | null) ?? null,
          (txn.timezone as string | null) ?? null,
          Number(txn.timestamp_unix),
          (txn.payee as string | null) ?? null,
          (txn.note as string | null) ?? null,
          (txn.tags as string) ?? '[]',
          (txn.attachments as string | null) ?? null,
          (txn.location_name as string | null) ?? null,
          (txn.latitude as number | null) ?? null,
          (txn.longitude as number | null) ?? null,
          (txn.recurring_id as string | null) ?? null,
          txn.created_at as string,
          txn.updated_at as string,
          txn.is_deleted ? 1 : 0,
        ]
      );
    }

    for (const rec of recurring) {
      db.runSync(
        `INSERT INTO recurring_transactions (
           id, series_id, type, amount, currency, account_id, to_account_id, category_id,
           payee, note, frequency, interval_count, anchor_date, scheduled_time, timezone,
           end_date, next_due_date, next_override_date, auto_submit, active, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          rec.id as string,
          rec.series_id as string,
          rec.type as string,
          Number(rec.amount),
          rec.currency as string,
          rec.account_id as string,
          (rec.to_account_id as string | null) ?? null,
          (rec.category_id as string | null) ?? null,
          (rec.payee as string | null) ?? null,
          (rec.note as string | null) ?? null,
          rec.frequency as string,
          Number(rec.interval_count ?? 1),
          rec.anchor_date as string,
          (rec.scheduled_time as string | null) ?? null,
          (rec.timezone as string | null) ?? null,
          (rec.end_date as string | null) ?? null,
          rec.next_due_date as string,
          (rec.next_override_date as string | null) ?? null,
          rec.auto_submit ? 1 : 0,
          rec.active ? 1 : 0,
          rec.created_at as string,
          rec.updated_at as string,
        ]
      );
    }

    for (const b of bindings) {
      db.runSync(
        `INSERT INTO account_sms_bindings (
           account_id, thread_id, sender_address, min_date_ms,
           last_sms_balance, last_sms_balance_currency, last_sms_balance_date_ms,
           dismissed_balance_date_ms, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          b.account_id as string,
          b.thread_id as string,
          b.sender_address as string,
          Number(b.min_date_ms ?? 0),
          (b.last_sms_balance as number | null) ?? null,
          (b.last_sms_balance_currency as string | null) ?? null,
          (b.last_sms_balance_date_ms as number | null) ?? null,
          (b.dismissed_balance_date_ms as number | null) ?? null,
          b.created_at as string,
          b.updated_at as string,
        ]
      );
    }

    for (const s of suggestions) {
      db.runSync(
        `INSERT INTO sms_suggestions (
           id, sms_id, account_id, sender_address, sms_date_ms, date, time, type,
           amount, currency, original_amount, original_currency, merchant, merchant_raw,
           category_id, predicted_category_id, remaining_balance, balance_currency,
           note, raw_body, rule_id, status, transaction_id, duplicate_of_txn_id,
           location_name, latitude, longitude, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          s.id as string,
          s.sms_id as string,
          s.account_id as string,
          s.sender_address as string,
          Number(s.sms_date_ms),
          s.date as string,
          s.time as string,
          s.type as string,
          Number(s.amount),
          s.currency as string,
          (s.original_amount as number | null) ?? null,
          (s.original_currency as string | null) ?? null,
          (s.merchant as string | null) ?? null,
          (s.merchant_raw as string | null) ?? null,
          (s.category_id as string | null) ?? null,
          (s.predicted_category_id as string | null) ?? null,
          (s.remaining_balance as number | null) ?? null,
          (s.balance_currency as string | null) ?? null,
          (s.note as string | null) ?? null,
          s.raw_body as string,
          s.rule_id as string,
          s.status as string,
          (s.transaction_id as string | null) ?? null,
          (s.duplicate_of_txn_id as string | null) ?? null,
          (s.location_name as string | null) ?? null,
          (s.latitude as number | null) ?? null,
          (s.longitude as number | null) ?? null,
          s.created_at as string,
          s.updated_at as string,
        ]
      );
    }
  });

  const activeTxnRestored = transactions.filter((t) => !t.is_deleted).length;
  return {
    checkpointId: row.id,
    checkpointLabel: row.label,
    accountsRestored: accounts.length,
    categoriesRestored: orderedCategories.length,
    transactionsRestored: activeTxnRestored,
  };
}
