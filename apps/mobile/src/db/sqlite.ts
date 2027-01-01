import * as SQLite from 'expo-sqlite';
import { KNOWN_INCOME_CATEGORY_NAMES } from './category-tree';

let dbInstance: SQLite.SQLiteDatabase | null = null;

export function getDatabase(): SQLite.SQLiteDatabase {
  if (!dbInstance) {
    const db = SQLite.openDatabaseSync('finn.db');
    try {
      initDatabase(db);
    } catch (err) {
      try {
        db.closeSync();
      } catch {
        // Ignore close failure while propagating init error
      }
      throw err;
    }
    dbInstance = db;
  }
  return dbInstance;
}

export function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function initDatabase(db: SQLite.SQLiteDatabase) {
  // WAL + busy_timeout cannot run inside a transaction; configure them first
  db.execSync('PRAGMA journal_mode = WAL;');
  db.execSync('PRAGMA synchronous = NORMAL;');
  db.execSync('PRAGMA busy_timeout = 5000;');
  db.execSync('PRAGMA foreign_keys = ON;');

  db.withTransactionSync(() => {
    createSchemaAndIndexes(db);
    seedDefaultCategories(db);
    backfillAndEnsureIncomeCategories(db);
    seedDefaultAccountIfEmpty(db);
  });
}

function createSchemaAndIndexes(db: SQLite.SQLiteDatabase) {

  // Accounts table
  db.execSync(`
    CREATE TABLE IF NOT EXISTS accounts (
      id              TEXT PRIMARY KEY,
      name            TEXT NOT NULL,
      type            TEXT NOT NULL,
      currency        TEXT NOT NULL,
      initial_balance REAL NOT NULL DEFAULT 0,
      color           TEXT,
      icon            TEXT,
      note            TEXT,
      archived        INTEGER NOT NULL DEFAULT 0,
      created_at      TEXT NOT NULL,
      updated_at      TEXT NOT NULL
    );
  `);

  // Categories table
  db.execSync(`
    CREATE TABLE IF NOT EXISTS categories (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      parent_id  TEXT,
      icon       TEXT,
      color      TEXT,
      kind       TEXT,
      is_system  INTEGER NOT NULL DEFAULT 0,
      archived   INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

  // Migrate existing DBs that predate categories.kind
  const catCols = db.getAllSync<{ name: string }>('PRAGMA table_info(categories);');
  if (!catCols.some((c) => c.name === 'kind')) {
    db.execSync('ALTER TABLE categories ADD COLUMN kind TEXT;');
  }

  // Transactions table
  db.execSync(`
    CREATE TABLE IF NOT EXISTS transactions (
      id               TEXT PRIMARY KEY,
      type             TEXT NOT NULL,
      amount           REAL NOT NULL,
      currency         TEXT NOT NULL,
      exchange_rate    REAL NOT NULL DEFAULT 1.0,
      converted_amount REAL NOT NULL,
      account_id       TEXT NOT NULL,
      to_account_id    TEXT,
      category_id      TEXT,
      date             TEXT NOT NULL,
      time             TEXT,
      timezone         TEXT,
      timestamp_unix   INTEGER NOT NULL,
      payee            TEXT,
      note             TEXT,
      tags             TEXT NOT NULL DEFAULT '[]',
      attachments      TEXT,
      location_name    TEXT,
      latitude         REAL,
      longitude        REAL,
      recurring_id     TEXT,
      created_at       TEXT NOT NULL,
      updated_at       TEXT NOT NULL,
      is_deleted       INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );
  `);

  const txnCols = db.getAllSync<{ name: string }>('PRAGMA table_info(transactions);');
  if (!txnCols.some((c) => c.name === 'recurring_id')) {
    db.execSync('ALTER TABLE transactions ADD COLUMN recurring_id TEXT;');
  }

  // Recurring transactions table (supports versioned schedule history via series_id + end_date)
  db.execSync(`
    CREATE TABLE IF NOT EXISTS recurring_transactions (
      id                 TEXT PRIMARY KEY,
      series_id          TEXT NOT NULL,
      type               TEXT NOT NULL,
      amount             REAL NOT NULL,
      currency           TEXT NOT NULL,
      account_id         TEXT NOT NULL,
      to_account_id      TEXT,
      category_id        TEXT,
      payee              TEXT,
      note               TEXT,
      frequency          TEXT NOT NULL,
      interval_count     INTEGER NOT NULL DEFAULT 1,
      anchor_date        TEXT NOT NULL,
      scheduled_time     TEXT,
      timezone           TEXT,
      end_date           TEXT,
      next_due_date      TEXT NOT NULL,
      next_override_date TEXT,
      auto_submit        INTEGER NOT NULL DEFAULT 0,
      active             INTEGER NOT NULL DEFAULT 1,
      created_at         TEXT NOT NULL,
      updated_at         TEXT NOT NULL,
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );
  `);

  // Account -> SMS thread bindings (1 thread bound per account)
  db.execSync(`
    CREATE TABLE IF NOT EXISTS account_sms_bindings (
      account_id                TEXT PRIMARY KEY,
      thread_id                 TEXT NOT NULL,
      sender_address            TEXT NOT NULL,
      min_date_ms               INTEGER NOT NULL DEFAULT 0,
      last_sms_balance          REAL,
      last_sms_balance_currency TEXT,
      last_sms_balance_date_ms  INTEGER,
      dismissed_balance_date_ms INTEGER,
      created_at                TEXT NOT NULL,
      updated_at                TEXT NOT NULL,
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    );
  `);

  // Extracted SMS transaction suggestions & deduplication log
  db.execSync(`
    CREATE TABLE IF NOT EXISTS sms_suggestions (
      id                  TEXT PRIMARY KEY,
      sms_id              TEXT NOT NULL,
      account_id          TEXT NOT NULL,
      sender_address      TEXT NOT NULL,
      sms_date_ms         INTEGER NOT NULL,
      date                TEXT NOT NULL,
      time                TEXT NOT NULL,
      type                TEXT NOT NULL,
      amount              REAL NOT NULL,
      currency            TEXT NOT NULL,
      original_amount     REAL,
      original_currency   TEXT,
      merchant            TEXT,
      merchant_raw        TEXT,
      category_id         TEXT,
      predicted_category_id TEXT,
      remaining_balance   REAL,
      balance_currency    TEXT,
      note                TEXT,
      raw_body            TEXT NOT NULL,
      rule_id             TEXT NOT NULL,
      status              TEXT NOT NULL DEFAULT 'pending',
      transaction_id      TEXT,
      duplicate_of_txn_id TEXT,
      location_name       TEXT,
      latitude            REAL,
      longitude           REAL,
      created_at          TEXT NOT NULL,
      updated_at          TEXT NOT NULL,
      UNIQUE(account_id, sms_id),
      FOREIGN KEY (account_id) REFERENCES accounts(id)
    );
  `);

  const smsCols = db.getAllSync<{ name: string }>('PRAGMA table_info(sms_suggestions);');
  if (!smsCols.some((c) => c.name === 'duplicate_of_txn_id')) {
    db.execSync('ALTER TABLE sms_suggestions ADD COLUMN duplicate_of_txn_id TEXT;');
  }
  if (!smsCols.some((c) => c.name === 'location_name')) {
    db.execSync('ALTER TABLE sms_suggestions ADD COLUMN location_name TEXT;');
  }
  if (!smsCols.some((c) => c.name === 'latitude')) {
    db.execSync('ALTER TABLE sms_suggestions ADD COLUMN latitude REAL;');
  }
  if (!smsCols.some((c) => c.name === 'longitude')) {
    db.execSync('ALTER TABLE sms_suggestions ADD COLUMN longitude REAL;');
  }
  if (!smsCols.some((c) => c.name === 'predicted_category_id')) {
    db.execSync('ALTER TABLE sms_suggestions ADD COLUMN predicted_category_id TEXT;');
  }

  // Telemetry table recording when users correct auto-suggested values
  db.execSync(`
    CREATE TABLE IF NOT EXISTS prediction_corrections (
      id                TEXT PRIMARY KEY,
      source            TEXT NOT NULL,
      field             TEXT NOT NULL,
      predicted_value   TEXT,
      corrected_value   TEXT,
      context_json      TEXT,
      transaction_id    TEXT,
      sms_suggestion_id TEXT,
      created_at        TEXT NOT NULL
    );
  `);

  // Structured model evaluation telemetry queue structured for Google Cloud Logging / BigQuery
  db.execSync(`
    CREATE TABLE IF NOT EXISTS prediction_telemetry_events (
      id             TEXT PRIMARY KEY,
      schema_version TEXT NOT NULL,
      model_version  TEXT NOT NULL,
      event_type     TEXT NOT NULL,
      account_ok     INTEGER,
      type_ok        INTEGER,
      category_ok    INTEGER,
      amount_pill_ok INTEGER,
      latency_ms     REAL,
      payload_json   TEXT NOT NULL,
      created_at     TEXT NOT NULL,
      synced_at      TEXT
    );
  `);

  // Persistent backup checkpoints created before overwrite imports (enables one-tap rollback)
  db.execSync(`
    CREATE TABLE IF NOT EXISTS import_backups (
      id                 TEXT PRIMARY KEY,
      label              TEXT NOT NULL,
      reason             TEXT NOT NULL,
      accounts_count     INTEGER NOT NULL,
      categories_count   INTEGER NOT NULL,
      transactions_count INTEGER NOT NULL,
      payload_json       TEXT NOT NULL,
      created_at         TEXT NOT NULL
    );
  `);

  // Sync metadata table
  db.execSync(`
    CREATE TABLE IF NOT EXISTS sync_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  // Secondary indexes for balances, feed, category usage, geo, recurring, and SMS matching
  db.execSync(`
    CREATE INDEX IF NOT EXISTS idx_transactions_account_del_ts
      ON transactions(account_id, is_deleted, timestamp_unix DESC);
    CREATE INDEX IF NOT EXISTS idx_transactions_to_account_del
      ON transactions(to_account_id, is_deleted) WHERE to_account_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_transactions_del_ts
      ON transactions(is_deleted, timestamp_unix DESC);
    CREATE INDEX IF NOT EXISTS idx_transactions_cat_del
      ON transactions(category_id, is_deleted);
    CREATE INDEX IF NOT EXISTS idx_transactions_del_type_date
      ON transactions(is_deleted, type, date);
    CREATE INDEX IF NOT EXISTS idx_transactions_recurring
      ON transactions(recurring_id) WHERE recurring_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_transactions_geo
      ON transactions(is_deleted, latitude, longitude)
      WHERE latitude IS NOT NULL AND longitude IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_transactions_payee_lookup
      ON transactions(is_deleted, type, LOWER(TRIM(payee)))
      WHERE payee IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_recurring_active_auto
      ON recurring_transactions(active, auto_submit, next_due_date);
    CREATE INDEX IF NOT EXISTS idx_recurring_series
      ON recurring_transactions(series_id);
    CREATE INDEX IF NOT EXISTS idx_sms_suggestions_status_acc_date
      ON sms_suggestions(status, account_id, sms_date_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_sms_suggestions_acc_txn
      ON sms_suggestions(account_id, transaction_id) WHERE transaction_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_categories_arch_parent
      ON categories(archived, parent_id);
    CREATE INDEX IF NOT EXISTS idx_pred_corr_source_field_ts
      ON prediction_corrections(source, field, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pred_corr_sms
      ON prediction_corrections(sms_suggestion_id) WHERE sms_suggestion_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_pred_telemetry_sync_created
      ON prediction_telemetry_events(synced_at, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_import_backups_created
      ON import_backups(created_at DESC);
  `);
}

const DEFAULT_CATEGORIES: Array<[string, string | null, string | null, string | null, 'income' | 'expense']> = [
  // Income
  ['Income', null, '💰', '#4CAF50', 'income'],
  ['Salary & Wages', 'Income', '💼', '#66BB6A', 'income'],
  ['Freelance & Contract', 'Income', '💻', '#81C784', 'income'],
  ['Investments & Dividends', 'Income', '📈', '#A5D6A7', 'income'],
  ['Interest & Yield', 'Income', '🪙', '#C8E6C9', 'income'],
  ['Gifts & Grants', 'Income', '🎁', '#E8F5E9', 'income'],
  ['Refunds & Reimbursements', 'Income', '🔄', '#A5D6A7', 'income'],
  ['Other Income', 'Income', '➕', '#81C784', 'income'],
  // Food & Dining
  ['Food & Dining', null, '🍔', '#FF9800', 'expense'],
  ['Groceries', 'Food & Dining', '🛒', '#FFA726', 'expense'],
  ['Restaurants & Dining Out', 'Food & Dining', '🍽️', '#FFB74D', 'expense'],
  ['Coffee Shops & Cafes', 'Food & Dining', '☕', '#FFE0B2', 'expense'],
  // Transportation
  ['Transportation', null, '🚗', '#9C27B0', 'expense'],
  ['Fuel & Gas', 'Transportation', '⛽', '#AB47BC', 'expense'],
  ['Public Transit', 'Transportation', '🚌', '#BA68C8', 'expense'],
  ['Rideshare & Taxis', 'Transportation', '🚕', '#CE93D8', 'expense'],
  // Housing & Utilities
  ['Housing', null, '🏠', '#2196F3', 'expense'],
  ['Rent & Mortgage', 'Housing', '🔑', '#42A5F5', 'expense'],
  ['Utilities', null, '💡', '#03A9F4', 'expense'],
  ['Electricity', 'Utilities', '⚡', '#29B6F6', 'expense'],
  ['Internet & Phone', 'Utilities', '🌐', '#B3E5FC', 'expense'],
  // Lifestyle
  ['Entertainment & Leisure', null, '🎉', '#E91E63', 'expense'],
  ['Shopping & Electronics', null, '🛍️', '#00BCD4', 'expense'],
  ['Health & Wellness', null, '🏥', '#4CAF50', 'expense'],
  ['Pharmacy & Medication', 'Health & Wellness', '💊', '#81C784', 'expense'],
  // Other
  ['Other', null, '📦', '#9E9E9E', 'expense'],
];

function seedDefaultCategories(db: SQLite.SQLiteDatabase) {
  const countRow = db.getFirstSync<{ count: number }>('SELECT count(*) as count FROM categories;');
  if (countRow && countRow.count > 0) {
    return;
  }

  const now = new Date().toISOString();
  const parentIdMap: Record<string, string> = {};

  // First pass: insert roots
  for (const [name, parentName, icon, color, kind] of DEFAULT_CATEGORIES) {
    if (!parentName) {
      const id = generateUUID();
      parentIdMap[name] = id;
      db.runSync(
        `INSERT INTO categories (id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?, ?, 1, 0, ?, ?);`,
        [id, name, icon, color, kind, now, now]
      );
    }
  }

  // Second pass: insert children
  for (const [name, parentName, icon, color, kind] of DEFAULT_CATEGORIES) {
    if (parentName) {
      const parentId = parentIdMap[parentName] || null;
      const id = generateUUID();
      db.runSync(
        `INSERT INTO categories (id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?);`,
        [id, name, parentId, icon, color, kind, now, now]
      );
    }
  }
}

export function backfillAndEnsureIncomeCategories(db: SQLite.SQLiteDatabase) {
  const rows = db.getAllSync<{
    id: string;
    name: string;
    parent_id: string | null;
    kind: string | null;
    archived: number;
  }>('SELECT id, name, parent_id, kind, archived FROM categories;');

  const byId = new Map(rows.map((r) => [r.id, r]));
  let activeIncomeCount = 0;

  for (const row of rows) {
    let inferredKind: 'income' | 'expense' = 'expense';
    if (row.kind === 'income' || row.kind === 'expense') {
      inferredKind = row.kind;
    } else {
      let curr: typeof row | undefined = row;
      const visited = new Set<string>();
      while (curr) {
        const lower = curr.name.trim().toLowerCase();
        if (KNOWN_INCOME_CATEGORY_NAMES.has(lower) || lower.includes('income')) {
          inferredKind = 'income';
          break;
        }
        if (!curr.parent_id || visited.has(curr.id)) break;
        visited.add(curr.id);
        curr = byId.get(curr.parent_id);
      }
      db.runSync('UPDATE categories SET kind = ? WHERE id = ?;', [inferredKind, row.id]);
    }
    if (inferredKind === 'income' && !row.archived) {
      activeIncomeCount += 1;
    }
  }

  // Ensure default income categories always exist even if previously deleted or missing
  if (activeIncomeCount === 0) {
    const now = new Date().toISOString();
    const incomeRootId = generateUUID();
    db.runSync(
      `INSERT INTO categories (id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at)
       VALUES (?, 'Income', NULL, '💰', '#4CAF50', 'income', 1, 0, ?, ?);`,
      [incomeRootId, now, now]
    );
    const defaults: Array<[string, string, string]> = [
      ['Salary & Wages', '💼', '#66BB6A'],
      ['Freelance & Contract', '💻', '#81C784'],
      ['Investments & Dividends', '📈', '#A5D6A7'],
      ['Interest & Yield', '🪙', '#C8E6C9'],
      ['Gifts & Grants', '🎁', '#E8F5E9'],
      ['Refunds & Reimbursements', '🔄', '#A5D6A7'],
      ['Other Income', '➕', '#81C784'],
    ];
    for (const [name, icon, color] of defaults) {
      db.runSync(
        `INSERT INTO categories (id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'income', 1, 0, ?, ?);`,
        [generateUUID(), name, incomeRootId, icon, color, now, now]
      );
    }
  }
}

function seedDefaultAccountIfEmpty(db: SQLite.SQLiteDatabase) {
  const countRow = db.getFirstSync<{ count: number }>('SELECT count(*) as count FROM accounts;');
  if (!countRow || countRow.count === 0) {
    const now = new Date().toISOString();
    const id = generateUUID();
    db.runSync(
      `INSERT INTO accounts (id, name, type, currency, initial_balance, color, icon, note, archived, created_at, updated_at)
       VALUES (?, 'Main Account', 'checking', 'USD', 0, '#2196F3', '💳', 'Default checking account', 0, ?, ?);`,
      [id, now, now]
    );
  }
}
