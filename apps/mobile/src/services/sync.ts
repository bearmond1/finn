import { createFinnClient, type paths } from '@finn/api-client';
import { deleteMetaValue, getMetaValue, setMetaValue } from '../db/settings';
import { backfillAndEnsureIncomeCategories, getDatabase, generateUUID } from '../db/sqlite';
import { AccountType, SyncMeta, TransactionType } from '../db/types';
import { isStringArray, safeJsonParse } from '@/utils/errors';

type SyncPushRequest =
  paths['/api/v1/sync/push']['post']['requestBody']['content']['application/json'];

interface LocalAccountRow {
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
}

interface LocalCategoryRow {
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
}

interface LocalTransactionRow {
  id: string;
  type: TransactionType;
  amount: number;
  currency: string;
  exchange_rate: number;
  converted_amount: number;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  date: string;
  time: string | null;
  timezone: string | null;
  timestamp_unix: number;
  payee: string | null;
  note: string | null;
  tags: string | null;
  attachments: string | null;
  location_name: string | null;
  latitude: number | null;
  longitude: number | null;
  recurring_id: string | null;
  created_at: string;
  updated_at: string;
  is_deleted: number;
}

interface LocalRecurringRow {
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
  frequency: string;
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
}

interface LocalPredictionCorrectionRow {
  id: string;
  source: string;
  field: string;
  predicted_value: string | null;
  corrected_value: string | null;
  context_json: string | null;
  transaction_id: string | null;
  sms_suggestion_id: string | null;
  created_at: string;
}

function extractApiErrorDetail(error: unknown, fallback: string): string {
  if (error && typeof error === 'object' && 'detail' in error) {
    const detail = (error as { detail?: unknown }).detail;
    if (typeof detail === 'string' && detail.trim().length > 0) {
      return detail;
    }
  }
  return fallback;
}

export function getSyncMeta(): SyncMeta {
  let deviceId = getMetaValue('device_id');
  if (!deviceId) {
    deviceId = `mobile-${generateUUID()}`;
    setMetaValue('device_id', deviceId);
  }

  let serverUrl = getMetaValue('server_url');
  if (!serverUrl) {
    serverUrl = 'http://localhost:8000';
    setMetaValue('server_url', serverUrl);
  }

  return {
    device_id: deviceId,
    server_url: serverUrl,
    auth_token: getMetaValue('auth_token'),
    auth_email: getMetaValue('auth_email'),
    last_sync_at: getMetaValue('last_sync_at'),
  };
}

export function saveSyncMeta(updates: Partial<SyncMeta>): void {
  const db = getDatabase();
  db.withTransactionSync(() => {
    for (const [key, val] of Object.entries(updates)) {
      if (val !== undefined && val !== null) {
        setMetaValue(key, String(val));
      } else if (val === null) {
        deleteMetaValue(key);
      }
    }
  });
}

export async function loginUser(email: string, password: string): Promise<string> {
  const meta = getSyncMeta();
  const client = createFinnClient(meta.server_url);

  const { data, error } = await client.POST('/api/v1/auth/login', {
    body: { email, password },
  });

  if (error || !data) {
    throw new Error(extractApiErrorDetail(error, 'Login failed'));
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
    throw new Error(extractApiErrorDetail(error, 'Registration failed'));
  }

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
    recurring_transactions: number;
    prediction_corrections: number;
  };
  pulled: {
    accounts: number;
    categories: number;
    transactions: number;
    recurring_transactions: number;
    prediction_corrections: number;
  };
  serverPushAt?: string;
}

let cloudSyncInFlight: Promise<SyncResult> | null = null;

export async function runSync(force = false): Promise<SyncResult> {
  if (cloudSyncInFlight) {
    return cloudSyncInFlight;
  }

  const exec = async (): Promise<SyncResult> => {
    const meta = getSyncMeta();
    if (!meta.auth_token) {
      throw new Error('Not logged in. Please sign in to sync with cloud.');
    }

    const client = createFinnClient(meta.server_url, meta.auth_token);
    const db = getDatabase();

    // Step 1: Gather local state for Push
    const localAccounts = db.getAllSync<LocalAccountRow>('SELECT * FROM accounts;');
    const localCategories = db.getAllSync<LocalCategoryRow>('SELECT * FROM categories;');
    const localTransactions = db.getAllSync<LocalTransactionRow>('SELECT * FROM transactions;');
    const localRecurring = db.getAllSync<LocalRecurringRow>(
      'SELECT * FROM recurring_transactions;'
    );
    const localPredictions = db.getAllSync<LocalPredictionCorrectionRow>(
      'SELECT * FROM prediction_corrections;'
    );

    const pushPayload: SyncPushRequest = {
      device_id: meta.device_id,
      force,
      accounts: localAccounts.map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        currency: a.currency,
        initial_balance: a.initial_balance,
        color: a.color ?? undefined,
        icon: a.icon ?? undefined,
        note: a.note ?? undefined,
        archived: Boolean(a.archived),
        created_at: a.created_at,
        updated_at: a.updated_at,
      })),
      categories: localCategories.map((c) => ({
        id: c.id,
        name: c.name,
        parent_id: c.parent_id ?? undefined,
        icon: c.icon ?? undefined,
        color: c.color ?? undefined,
        kind: c.kind ?? undefined,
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
        to_account_id: t.to_account_id ?? undefined,
        category_id: t.category_id ?? undefined,
        date: t.date,
        time: t.time ?? undefined,
        timezone: t.timezone ?? undefined,
        timestamp_unix: t.timestamp_unix,
        payee: t.payee ?? undefined,
        note: t.note ?? undefined,
        tags: safeJsonParse<string[]>(t.tags, [], isStringArray),
        attachments: t.attachments
          ? safeJsonParse<string[] | undefined>(t.attachments, undefined, isStringArray)
          : undefined,
        location_name: t.location_name ?? undefined,
        latitude: t.latitude ?? undefined,
        longitude: t.longitude ?? undefined,
        recurring_id: t.recurring_id ?? undefined,
        created_at: t.created_at,
        updated_at: t.updated_at,
        is_deleted: Boolean(t.is_deleted),
      })),
      recurring_transactions: localRecurring.map((r) => ({
        id: r.id,
        series_id: r.series_id,
        type: r.type,
        amount: r.amount,
        currency: r.currency,
        account_id: r.account_id,
        to_account_id: r.to_account_id ?? undefined,
        category_id: r.category_id ?? undefined,
        payee: r.payee ?? undefined,
        note: r.note ?? undefined,
        frequency: r.frequency,
        interval_count: r.interval_count,
        anchor_date: r.anchor_date,
        scheduled_time: r.scheduled_time ?? undefined,
        timezone: r.timezone ?? undefined,
        end_date: r.end_date ?? undefined,
        next_due_date: r.next_due_date,
        next_override_date: r.next_override_date ?? undefined,
        auto_submit: Boolean(r.auto_submit),
        active: Boolean(r.active),
        created_at: r.created_at,
        updated_at: r.updated_at,
      })),
      prediction_corrections: localPredictions.map((p) => ({
        id: p.id,
        source: p.source,
        field: p.field,
        predicted_value: p.predicted_value ?? undefined,
        corrected_value: p.corrected_value ?? undefined,
        context_json: p.context_json ?? undefined,
        transaction_id: p.transaction_id ?? undefined,
        sms_suggestion_id: p.sms_suggestion_id ?? undefined,
        created_at: p.created_at,
      })),
    };

    // Step 2: Push
    const pushRes = await client.POST('/api/v1/sync/push', {
      body: pushPayload,
    });

    if (pushRes.error) {
      if (pushRes.response.status === 409) {
        throw new Error(
          `Sync conflict: ${extractApiErrorDetail(pushRes.error, 'Server has newer changes')}`
        );
      }
      throw new Error(extractApiErrorDetail(pushRes.error, 'Failed to push changes to server'));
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
      throw new Error(extractApiErrorDetail(pullRes.error, 'Failed to pull changes from server'));
    }

    const pulledData = pullRes.data;
    const serverTime = pulledData.server_time || new Date().toISOString();

    // Step 4: Upsert pulled records atomically into local SQLite
    db.withTransactionSync(() => {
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
            a.color ?? null,
            a.icon ?? null,
            a.note ?? null,
            a.archived ? 1 : 0,
            a.created_at,
            a.updated_at,
          ]
        );
      }

      for (const c of pulledData.categories || []) {
        db.runSync(
          `INSERT INTO categories (id, name, parent_id, icon, color, kind, is_system, archived, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             parent_id = excluded.parent_id,
             icon = excluded.icon,
             color = excluded.color,
             kind = COALESCE(excluded.kind, categories.kind),
             is_system = excluded.is_system,
             archived = excluded.archived,
             updated_at = excluded.updated_at;`,
          [
            c.id,
            c.name,
            c.parent_id ?? null,
            c.icon ?? null,
            c.color ?? null,
            c.kind ?? null,
            c.is_system ? 1 : 0,
            c.archived ? 1 : 0,
            c.created_at || new Date().toISOString(),
            c.updated_at || new Date().toISOString(),
          ]
        );
      }
      backfillAndEnsureIncomeCategories(db);

      for (const t of pulledData.transactions || []) {
        db.runSync(
          `INSERT INTO transactions (
            id, type, amount, currency, exchange_rate, converted_amount,
            account_id, to_account_id, category_id,
            date, time, timezone, timestamp_unix,
            payee, note, tags, attachments, location_name, latitude, longitude, recurring_id,
            created_at, updated_at, is_deleted
          ) VALUES (
            ?, ?, ?, ?, ?, ?,
            ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?, ?,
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
            attachments = excluded.attachments,
            location_name = COALESCE(excluded.location_name, transactions.location_name),
            latitude = COALESCE(excluded.latitude, transactions.latitude),
            longitude = COALESCE(excluded.longitude, transactions.longitude),
            recurring_id = excluded.recurring_id,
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
            t.to_account_id ?? null,
            t.category_id ?? null,
            t.date,
            t.time ?? null,
            t.timezone ?? null,
            t.timestamp_unix,
            t.payee ?? null,
            t.note ?? null,
            JSON.stringify(t.tags || []),
            t.attachments ? JSON.stringify(t.attachments) : null,
            t.location_name ?? null,
            t.latitude ?? null,
            t.longitude ?? null,
            t.recurring_id ?? null,
            t.created_at,
            t.updated_at,
            t.is_deleted ? 1 : 0,
          ]
        );
      }

      for (const r of pulledData.recurring_transactions || []) {
        db.runSync(
          `INSERT INTO recurring_transactions (
            id, series_id, type, amount, currency, account_id, to_account_id, category_id,
            payee, note, frequency, interval_count, anchor_date, scheduled_time, timezone,
            end_date, next_due_date, next_override_date, auto_submit, active,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            series_id = excluded.series_id,
            type = excluded.type,
            amount = excluded.amount,
            currency = excluded.currency,
            account_id = excluded.account_id,
            to_account_id = excluded.to_account_id,
            category_id = excluded.category_id,
            payee = excluded.payee,
            note = excluded.note,
            frequency = excluded.frequency,
            interval_count = excluded.interval_count,
            anchor_date = excluded.anchor_date,
            scheduled_time = excluded.scheduled_time,
            timezone = excluded.timezone,
            end_date = excluded.end_date,
            next_due_date = excluded.next_due_date,
            next_override_date = excluded.next_override_date,
            auto_submit = excluded.auto_submit,
            active = excluded.active,
            updated_at = excluded.updated_at;`,
          [
            r.id,
            r.series_id,
            r.type,
            Number(r.amount),
            r.currency,
            r.account_id,
            r.to_account_id ?? null,
            r.category_id ?? null,
            r.payee ?? null,
            r.note ?? null,
            r.frequency,
            Number(r.interval_count ?? 1),
            r.anchor_date,
            r.scheduled_time ?? null,
            r.timezone ?? null,
            r.end_date ?? null,
            r.next_due_date,
            r.next_override_date ?? null,
            r.auto_submit ? 1 : 0,
            r.active ? 1 : 0,
            r.created_at,
            r.updated_at,
          ]
        );
      }

      for (const p of pulledData.prediction_corrections || []) {
        db.runSync(
          `INSERT INTO prediction_corrections (
            id, source, field, predicted_value, corrected_value,
            context_json, transaction_id, sms_suggestion_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            source = excluded.source,
            field = excluded.field,
            predicted_value = excluded.predicted_value,
            corrected_value = excluded.corrected_value,
            context_json = COALESCE(excluded.context_json, prediction_corrections.context_json),
            transaction_id = COALESCE(excluded.transaction_id, prediction_corrections.transaction_id),
            sms_suggestion_id = COALESCE(excluded.sms_suggestion_id, prediction_corrections.sms_suggestion_id),
            created_at = excluded.created_at;`,
          [
            p.id,
            p.source,
            p.field,
            p.predicted_value ?? null,
            p.corrected_value ?? null,
            p.context_json ?? null,
            p.transaction_id ?? null,
            p.sms_suggestion_id ?? null,
            p.created_at,
          ]
        );
      }

      setMetaValue('last_sync_at', serverTime);
    });

    return {
      pushed: {
        accounts: pushPayload.accounts?.length ?? 0,
        categories: pushPayload.categories?.length ?? 0,
        transactions: pushPayload.transactions?.length ?? 0,
        recurring_transactions: pushPayload.recurring_transactions?.length ?? 0,
        prediction_corrections: pushPayload.prediction_corrections?.length ?? 0,
      },
      pulled: {
        accounts: (pulledData.accounts || []).length,
        categories: (pulledData.categories || []).length,
        transactions: (pulledData.transactions || []).length,
        recurring_transactions: (pulledData.recurring_transactions || []).length,
        prediction_corrections: (pulledData.prediction_corrections || []).length,
      },
      serverPushAt: serverTime,
    };
  };

  cloudSyncInFlight = exec().finally(() => {
    cloudSyncInFlight = null;
  });
  return cloudSyncInFlight;
}
