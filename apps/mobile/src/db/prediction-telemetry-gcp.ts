import {
  buildGcpCloudLoggingEntry,
  buildGcpEntriesWriteRequest,
  buildTelemetryJsonPayload,
  PREDICTION_MODEL_VERSION,
  TELEMETRY_SCHEMA_VERSION,
  type GcpCloudLoggingEntry,
  type GcpEntriesWriteRequest,
  type PredictionTelemetryEventType,
  type PredictionTelemetryInput,
  type TelemetryJsonPayload,
} from './prediction-telemetry-gcp-math';
import { getMetaValue } from './settings';
import { generateUUID, getDatabase } from './sqlite';

const MAX_TELEMETRY_ROWS = 2000;

export interface ModelTelemetrySummary {
  totalEvents: number;
  pendingSyncCount: number;
  manualEvents: number;
  smsEvents: number;
  accountAccuracyPct: number | null;
  typeAccuracyPct: number | null;
  manualCategoryAccuracyPct: number | null;
  smsCategoryAccuracyPct: number | null;
  amountPillHitPct: number | null;
  avgLatencyMs: number | null;
  modelVersion: string;
}

export interface StoredTelemetryEventRow {
  id: string;
  schema_version: string;
  model_version: string;
  event_type: PredictionTelemetryEventType;
  account_ok: number | null;
  type_ok: number | null;
  category_ok: number | null;
  amount_pill_ok: number | null;
  latency_ms: number | null;
  payload_json: string;
  created_at: string;
  synced_at: string | null;
}

function toBoolInt(val: boolean | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  return val ? 1 : 0;
}

function toPct(okSum: number | null, total: number | null): number | null {
  const n = Number(total || 0);
  if (n <= 0) return null;
  return Math.round(((Number(okSum || 0) / n) * 100) * 10) / 10;
}

export function recordModelTelemetryEvent(
  input: Omit<PredictionTelemetryInput, 'id' | 'createdAt' | 'deviceId'>
): string {
  const db = getDatabase();
  const id = generateUUID();
  const createdAt = new Date().toISOString();
  const deviceId = getMetaValue('device_id');

  const payload = buildTelemetryJsonPayload({
    ...input,
    id,
    createdAt,
    deviceId,
  });

  db.runSync(
    `INSERT INTO prediction_telemetry_events (
       id, schema_version, model_version, event_type,
       account_ok, type_ok, category_ok, amount_pill_ok,
       latency_ms, payload_json, created_at, synced_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL);`,
    [
      id,
      TELEMETRY_SCHEMA_VERSION,
      PREDICTION_MODEL_VERSION,
      input.eventType,
      toBoolInt(input.accountOk),
      toBoolInt(input.typeOk),
      toBoolInt(input.categoryOk),
      toBoolInt(input.amountPillOk),
      payload.latency_ms,
      JSON.stringify(payload),
      createdAt,
    ]
  );

  const countRow = db.getFirstSync<{ cnt: number }>(
    'SELECT COUNT(*) AS cnt FROM prediction_telemetry_events;'
  );
  const total = Number(countRow?.cnt || 0);
  if (total > MAX_TELEMETRY_ROWS) {
    const excess = total - MAX_TELEMETRY_ROWS;
    db.runSync(
      `DELETE FROM prediction_telemetry_events
       WHERE id IN (
         SELECT id FROM prediction_telemetry_events
         ORDER BY CASE WHEN synced_at IS NOT NULL THEN 0 ELSE 1 END ASC, created_at ASC
         LIMIT ?
       );`,
      [excess]
    );
  }

  return id;
}

export function getModelTelemetrySummary(): ModelTelemetrySummary {
  const db = getDatabase();
  const row = db.getFirstSync<{
    total_events: number;
    pending_sync: number;
    manual_events: number;
    sms_events: number;
    acc_ok: number | null;
    acc_cnt: number;
    type_ok: number | null;
    type_cnt: number;
    mcat_ok: number | null;
    mcat_cnt: number;
    scat_ok: number | null;
    scat_cnt: number;
    pill_ok: number | null;
    pill_cnt: number;
    avg_lat: number | null;
  }>(
    `SELECT
       COUNT(*) AS total_events,
       SUM(CASE WHEN synced_at IS NULL THEN 1 ELSE 0 END) AS pending_sync,
       SUM(CASE WHEN event_type = 'manual_tx_saved' THEN 1 ELSE 0 END) AS manual_events,
       SUM(CASE WHEN event_type IN ('sms_accepted', 'sms_matched_existing') THEN 1 ELSE 0 END) AS sms_events,
       SUM(CASE WHEN account_ok = 1 THEN 1 ELSE 0 END) AS acc_ok,
       COUNT(account_ok) AS acc_cnt,
       SUM(CASE WHEN type_ok = 1 THEN 1 ELSE 0 END) AS type_ok,
       COUNT(type_ok) AS type_cnt,
       SUM(CASE WHEN event_type = 'manual_tx_saved' AND category_ok = 1 THEN 1 ELSE 0 END) AS mcat_ok,
       SUM(CASE WHEN event_type = 'manual_tx_saved' AND category_ok IS NOT NULL THEN 1 ELSE 0 END) AS mcat_cnt,
       SUM(CASE WHEN event_type IN ('sms_accepted', 'sms_matched_existing') AND category_ok = 1 THEN 1 ELSE 0 END) AS scat_ok,
       SUM(CASE WHEN event_type IN ('sms_accepted', 'sms_matched_existing') AND category_ok IS NOT NULL THEN 1 ELSE 0 END) AS scat_cnt,
       SUM(CASE WHEN amount_pill_ok = 1 THEN 1 ELSE 0 END) AS pill_ok,
       COUNT(amount_pill_ok) AS pill_cnt,
       AVG(latency_ms) AS avg_lat
     FROM prediction_telemetry_events;`
  );

  return {
    totalEvents: Number(row?.total_events || 0),
    pendingSyncCount: Number(row?.pending_sync || 0),
    manualEvents: Number(row?.manual_events || 0),
    smsEvents: Number(row?.sms_events || 0),
    accountAccuracyPct: toPct(row?.acc_ok ?? null, row?.acc_cnt ?? null),
    typeAccuracyPct: toPct(row?.type_ok ?? null, row?.type_cnt ?? null),
    manualCategoryAccuracyPct: toPct(row?.mcat_ok ?? null, row?.mcat_cnt ?? null),
    smsCategoryAccuracyPct: toPct(row?.scat_ok ?? null, row?.scat_cnt ?? null),
    amountPillHitPct: toPct(row?.pill_ok ?? null, row?.pill_cnt ?? null),
    avgLatencyMs:
      row?.avg_lat != null && Number.isFinite(Number(row.avg_lat))
        ? Math.round(Number(row.avg_lat) * 100) / 100
        : null,
    modelVersion: PREDICTION_MODEL_VERSION,
  };
}

export function listUnsyncedTelemetryEvents(limit = 200): StoredTelemetryEventRow[] {
  const db = getDatabase();
  const safeLimit = Math.max(1, Math.min(2000, Math.round(limit)));
  return db.getAllSync<StoredTelemetryEventRow>(
    `SELECT * FROM prediction_telemetry_events
     WHERE synced_at IS NULL
     ORDER BY created_at ASC
     LIMIT ?;`,
    [safeLimit]
  );
}

export function buildPendingGcpLoggingBatch(
  projectId = 'YOUR_GCP_PROJECT',
  limit = 200
): { request: GcpEntriesWriteRequest; eventIds: string[] } {
  const rows = listUnsyncedTelemetryEvents(limit);
  const entries: GcpCloudLoggingEntry[] = [];
  const eventIds: string[] = [];

  for (const r of rows) {
    try {
      const payload = JSON.parse(r.payload_json) as TelemetryJsonPayload;
      entries.push(buildGcpCloudLoggingEntry({ id: r.id, createdAt: r.created_at, payload }, projectId));
      eventIds.push(r.id);
    } catch {
      // skip malformed row
    }
  }

  return {
    request: buildGcpEntriesWriteRequest(entries, projectId),
    eventIds,
  };
}

export function exportModelTelemetryGcpNdjson(
  projectId = 'YOUR_GCP_PROJECT',
  limit = 1000
): { ndjson: string; count: number; eventIds: string[] } {
  const db = getDatabase();
  const safeLimit = Math.max(1, Math.min(2000, Math.round(limit)));
  const rows = db.getAllSync<StoredTelemetryEventRow>(
    `SELECT * FROM prediction_telemetry_events
     ORDER BY created_at ASC
     LIMIT ?;`,
    [safeLimit]
  );

  const lines: string[] = [];
  const eventIds: string[] = [];
  for (const r of rows) {
    try {
      const payload = JSON.parse(r.payload_json) as TelemetryJsonPayload;
      const entry = buildGcpCloudLoggingEntry(
        { id: r.id, createdAt: r.created_at, payload },
        projectId
      );
      lines.push(JSON.stringify(entry));
      eventIds.push(r.id);
    } catch {
      // ignore malformed row
    }
  }

  return {
    ndjson: lines.join('\n') + (lines.length > 0 ? '\n' : ''),
    count: lines.length,
    eventIds,
  };
}

export function markTelemetryEventsSynced(
  ids: string[],
  syncedAtIso = new Date().toISOString()
): number {
  if (ids.length === 0) return 0;
  const db = getDatabase();
  const placeholders = ids.map(() => '?').join(', ');
  const res = db.runSync(
    `UPDATE prediction_telemetry_events
     SET synced_at = ?
     WHERE id IN (${placeholders});`,
    [syncedAtIso, ...ids]
  );
  return res.changes;
}

export function clearModelTelemetryEvents(): void {
  const db = getDatabase();
  db.execSync('DELETE FROM prediction_telemetry_events;');
}
