import { createFinnClient } from '@finn/api-client';
import { backfillAndEnsureIncomeCategories, getDatabase, generateUUID } from '../db/sqlite';
import { SyncMeta } from '../db/types';

export function getSyncMeta(): SyncMeta {
  const db = getDatabase();
  const getVal = (key: string): string | null => {
    const row = db.getFirstSync<{ value: string }>('SELECT value FROM sync_meta WHERE key = ?;', [key]);
    return row ? row.value : null;
  };

  let deviceId = getVal('device_id');
  if (!deviceId) {
    deviceId = `mobile-${generateUUID()}`;
    db.runSync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?);', ['device_id', deviceId]);
  }

  let serverUrl = getVal('server_url');
  if (!serverUrl) {
    serverUrl = 'http://localhost:8000';
    db.runSync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?);', ['server_url', serverUrl]);
  }

  return {
    device_id: deviceId,
    server_url: serverUrl,
    auth_token: getVal('auth_token'),
    auth_email: getVal('auth_email'),
    last_sync_at: getVal('last_sync_at'),
  };
}

export function saveSyncMeta(updates: Partial<SyncMeta>): void {
  const db = getDatabase();
  for (const [key, val] of Object.entries(updates)) {
    if (val !== undefined && val !== null) {
      db.runSync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?);', [key, String(val)]);
    } else if (val === null) {
      db.runSync('DELETE FROM sync_meta WHERE key = ?;', [key]);
    }
  }
}

export async function loginUser(email: string, password: string): Promise<string> {
  const meta = getSyncMeta();
  const client = createFinnClient(meta.server_url);

  const { data, error } = await client.POST('/api/v1/auth/login', {
    body: { email, password },
  });

  if (error || !data) {
    throw new Error((error as any)?.detail || 'Login failed');
  }

  const token = data.access_token;
  saveSyncMeta({ auth_token: token, auth_email: email });
  return token;
}

export async function registerUser(email: string, password: string): Promise<string> {
  const meta = getSyncMeta();
  const client = createFinnClient(meta.server_url);

  const { data, error } = await client.POST('/api/v1/auth/register', {
    body: { email, password },
  });

  if (error || !data) {
    throw new Error((error as any)?.detail || 'Registration failed');
  }

  // Auto login after registration
  return loginUser(email, password);
}

export function logoutUser(): void {
  saveSyncMeta({ auth_token: null, auth_email: null, last_sync_at: null });
}

export interface SyncResult {
  pushed: {
    accounts: number;
    categories: number;
    transactions: number;
  };
  pulled: {
    accounts: number;
    categories: number;
    transactions: number;
  };
  serverPushAt?: string;
}

export async function runSync(force = false): Promise<SyncResult> {
  const meta = getSyncMeta();
  if (!meta.auth_token) {
    throw new Error('Not logged in. Please sign in to sync with cloud.');
  }

  const client = createFinnClient(meta.server_url, meta.auth_token);
  const db = getDatabase();

  // 1. Gather local state for Push
  const localAccounts = db.getAllSync<any>('SELECT * FROM accounts;');
  const localCategories = db.getAllSync<any>('SELECT * FROM categories;');
  const localTransactions = db.getAllSync<any>('SELECT * FROM transactions;');

  const pushPayload = {
    device_id: meta.device_id,
    force,
    accounts: localAccounts.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      currency: a.currency,
      initial_balance: a.initial_balance,
      color: a.color || undefined,
      icon: a.icon || undefined,
      note: a.note || undefined,
      archived: Boolean(a.archived),
      created_at: a.created_at,
      updated_at: a.updated_at,
    })),
    categories: localCategories.map((c) => ({
      id: c.id,
      name: c.name,
      parent_id: c.parent_id || undefined,
      icon: c.icon || undefined,
      color: c.color || undefined,
      is_system: Boolean(c.is_system),
      archived: Boolean(c.archived),
      created_at: c.created_at,
      updated_at: c.updated_at,
    })),
    transactions: localTransactions.map((t) => ({
      id: t.id,
      type: t.type,
      amount: t.amount,
      currency: t.currency,
      exchange_rate: t.exchange_rate,
      converted_amount: t.converted_amount,
      account_id: t.account_id,
      to_account_id: t.to_account_id || undefined,
      category_id: t.category_id || undefined,
      date: t.date,
      time: t.time || undefined,
      timezone: t.timezone || undefined,
      timestamp_unix: t.timestamp_unix,
      payee: t.payee || undefined,
      note: t.note || undefined,
      tags: JSON.parse(t.tags || '[]'),
      attachments: t.attachments ? JSON.parse(t.attachments) : undefined,
      location_name: t.location_name || undefined,
      latitude: t.latitude || undefined,
      longitude: t.longitude || undefined,
      created_at: t.created_at,
      updated_at: t.updated_at,
      is_deleted: Boolean(t.is_deleted),
    })),
  };

  // Step 2: Push
  const pushRes = await client.POST('/api/v1/sync/push', {
    body: pushPayload as any,
  });

  if (pushRes.error) {
    const err = pushRes.error as any;
    if (pushRes.response.status === 409) {
      throw new Error(`Sync conflict: ${err.detail || 'Server has newer changes'}`);
    }
    throw new Error(err.detail || 'Failed to push changes to server');
  }

  // Step 3: Pull
  const pullRes = await client.POST('/api/v1/sync/pull', {
    body: {
      device_id: meta.device_id,
      since: meta.last_sync_at || undefined,
      full: false,
    },
  });

  if (pullRes.error || !pullRes.data) {
    throw new Error((pullRes.error as any)?.detail || 'Failed to pull changes from server');
  }

  const pulledData = pullRes.data;

  // Step 4: Upsert pulled records into local SQLite
  // Upsert accounts
  for (const a of pulledData.accounts || []) {
    db.runSync(
      `INSERT INTO accounts (id, name, type, currency, initial_balance, color, icon, note, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        a.id,
        a.name,
        a.type,
        a.currency,
        Number(a.initial_balance),
        a.color || null,
        a.icon || null,
        a.note || null,
        a.archived ? 1 : 0,
        a.created_at,
        a.updated_at,
      ]
    );
  }

  // Upsert categories
  for (const c of pulledData.categories || []) {
    db.runSync(
      `INSERT INTO categories (id, name, parent_id, icon, color, is_system, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         parent_id = excluded.parent_id,
         icon = excluded.icon,
         color = excluded.color,
         is_system = excluded.is_system,
         archived = excluded.archived,
         updated_at = excluded.updated_at;`,
      [
        c.id,
        c.name,
        c.parent_id || null,
        c.icon || null,
        c.color || null,
        c.is_system ? 1 : 0,
        c.archived ? 1 : 0,
        c.created_at || new Date().toISOString(),
        c.updated_at || new Date().toISOString(),
      ]
    );
  }
  backfillAndEnsureIncomeCategories(db);

  // Upsert transactions
  for (const t of pulledData.transactions || []) {
    db.runSync(
      `INSERT INTO transactions (
        id, type, amount, currency, exchange_rate, converted_amount,
        account_id, to_account_id, category_id,
        date, time, timezone, timestamp_unix,
        payee, note, tags, attachments, location_name, latitude, longitude,
        created_at, updated_at, is_deleted
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?
      )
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
        location_name = COALESCE(excluded.location_name, transactions.location_name),
        latitude = COALESCE(excluded.latitude, transactions.latitude),
        longitude = COALESCE(excluded.longitude, transactions.longitude),
        updated_at = excluded.updated_at,
        is_deleted = excluded.is_deleted;`,
      [
        t.id,
        t.type,
        Number(t.amount),
        t.currency,
        Number(t.exchange_rate || 1),
        Number(t.converted_amount || t.amount),
        t.account_id,
        t.to_account_id || null,
        t.category_id || null,
        t.date,
        t.time || null,
        t.timezone || null,
        t.timestamp_unix,
        t.payee || null,
        t.note || null,
        JSON.stringify(t.tags || []),
        t.attachments ? JSON.stringify(t.attachments) : null,
        t.location_name || null,
        t.latitude || null,
        t.longitude || null,
        t.created_at,
        t.updated_at,
        t.is_deleted ? 1 : 0,
      ]
    );
  }

  // Update sync timestamp
  const serverTime = pulledData.server_time || new Date().toISOString();
  saveSyncMeta({ last_sync_at: serverTime });

  return {
    pushed: {
      accounts: pushPayload.accounts.length,
      categories: pushPayload.categories.length,
      transactions: pushPayload.transactions.length,
    },
    pulled: {
      accounts: (pulledData.accounts || []).length,
      categories: (pulledData.categories || []).length,
      transactions: (pulledData.transactions || []).length,
    },
    serverPushAt: serverTime,
  };
}
