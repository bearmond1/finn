import * as SQLite from 'expo-sqlite';

let dbInstance: SQLite.SQLiteDatabase | null = null;

export function getDatabase(): SQLite.SQLiteDatabase {
  if (!dbInstance) {
    dbInstance = SQLite.openDatabaseSync('finn.db');
    initDatabase(dbInstance);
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
  // PRAGMA foreign_keys = ON
  db.execSync('PRAGMA foreign_keys = ON;');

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
      is_system  INTEGER NOT NULL DEFAULT 0,
      archived   INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);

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
      created_at       TEXT NOT NULL,
      updated_at       TEXT NOT NULL,
      is_deleted       INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (account_id) REFERENCES accounts(id),
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );
  `);

  // Sync metadata table
  db.execSync(`
    CREATE TABLE IF NOT EXISTS sync_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  seedDefaultCategories(db);
  seedDefaultAccountIfEmpty(db);
}

const DEFAULT_CATEGORIES: Array<[string, string | null, string | null, string | null]> = [
  // Income
  ['Income', null, '💰', '#4CAF50'],
  ['Salary & Wages', 'Income', '💼', '#66BB6A'],
  ['Freelance & Contract', 'Income', '💻', '#81C784'],
  ['Investments & Dividends', 'Income', '📈', '#A5D6A7'],
  ['Other Income', 'Income', '➕', '#81C784'],
  // Food & Dining
  ['Food & Dining', null, '🍔', '#FF9800'],
  ['Groceries', 'Food & Dining', '🛒', '#FFA726'],
  ['Restaurants & Dining Out', 'Food & Dining', '🍽️', '#FFB74D'],
  ['Coffee Shops & Cafes', 'Food & Dining', '☕', '#FFE0B2'],
  // Transportation
  ['Transportation', null, '🚗', '#9C27B0'],
  ['Fuel & Gas', 'Transportation', '⛽', '#AB47BC'],
  ['Public Transit', 'Transportation', '🚌', '#BA68C8'],
  ['Rideshare & Taxis', 'Transportation', '🚕', '#CE93D8'],
  // Housing & Utilities
  ['Housing', null, '🏠', '#2196F3'],
  ['Rent & Mortgage', 'Housing', '🔑', '#42A5F5'],
  ['Utilities', null, '💡', '#03A9F4'],
  ['Electricity', 'Utilities', '⚡', '#29B6F6'],
  ['Internet & Phone', 'Utilities', '🌐', '#B3E5FC'],
  // Lifestyle
  ['Entertainment & Leisure', null, '🎉', '#E91E63'],
  ['Shopping & Electronics', null, '🛍️', '#00BCD4'],
  ['Health & Wellness', null, '🏥', '#4CAF50'],
  ['Pharmacy & Medication', 'Health & Wellness', '💊', '#81C784'],
  // Other
  ['Other', null, '📦', '#9E9E9E'],
];

function seedDefaultCategories(db: SQLite.SQLiteDatabase) {
  const countRow = db.getFirstSync<{ count: number }>('SELECT count(*) as count FROM categories;');
  if (countRow && countRow.count > 0) {
    return;
  }

  const now = new Date().toISOString();
  const parentIdMap: Record<string, string> = {};

  // First pass: insert roots
  for (const [name, parentName, icon, color] of DEFAULT_CATEGORIES) {
    if (!parentName) {
      const id = generateUUID();
      parentIdMap[name] = id;
      db.runSync(
        `INSERT INTO categories (id, name, parent_id, icon, color, is_system, archived, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?, 1, 0, ?, ?);`,
        [id, name, icon, color, now, now]
      );
    }
  }

  // Second pass: insert children
  for (const [name, parentName, icon, color] of DEFAULT_CATEGORIES) {
    if (parentName) {
      const parentId = parentIdMap[parentName] || null;
      const id = generateUUID();
      db.runSync(
        `INSERT INTO categories (id, name, parent_id, icon, color, is_system, archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, ?, ?);`,
        [id, name, parentId, icon, color, now, now]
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
