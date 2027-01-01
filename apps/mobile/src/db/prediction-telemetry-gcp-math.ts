export const TELEMETRY_SCHEMA_VERSION = 'finn.prediction_telemetry.v1';
export const PREDICTION_MODEL_VERSION = 'finn-pred-v2.2-multiscale';
export const GCP_PREDICTION_LOG_ID = 'finn_prediction_model';

export type PredictionTelemetryEventType =
  | 'manual_tx_saved'
  | 'sms_accepted'
  | 'sms_matched_existing';

export interface PredictionTelemetryInput {
  id: string;
  createdAt: string;
  deviceId: string | null;
  eventType: PredictionTelemetryEventType;
  accountOk: boolean | null;
  typeOk: boolean | null;
  categoryOk: boolean | null;
  amountPillOk: boolean | null;
  latencyMs: number | null;
  predicted: {
    accountId?: string | null;
    type?: string | null;
    categoryId?: string | null;
    hasTopAmount?: boolean;
    reason?: string | null;
  };
  actual: {
    accountId?: string | null;
    type?: string | null;
    categoryId?: string | null;
    amountBucket?: string | null;
  };
  features: {
    hasLocation: boolean;
    fineNearbyCount: number;
    coarseNearbyCount: number;
    hasSequenceContext: boolean;
    dueRecurringCount: number;
    timeBucket?: string | null;
    isWeekend?: boolean;
    isPaydayWindow?: boolean;
    hasMerchant?: boolean;
    isCrossCurrency?: boolean;
  };
  signalAttribution?: {
    predictedSignals?: Record<string, number> | null;
    actualSignals?: Record<string, number> | null;
  };
  activeWeightsSummary?: {
    manualConfirmations?: number;
    smsConfirmations?: number;
    summaryBadges?: string[];
  };
}

export interface TelemetryJsonPayload {
  schema_version: string;
  model_version: string;
  event_id: string;
  event_type: PredictionTelemetryEventType;
  device_id: string | null;
  created_at: string;
  latency_ms: number | null;
  outcomes: {
    account_ok: boolean | null;
    type_ok: boolean | null;
    category_ok: boolean | null;
    amount_pill_ok: boolean | null;
  };
  predicted: {
    account_id: string | null;
    type: string | null;
    category_id: string | null;
    has_top_amount: boolean;
    reason: string | null;
  };
  actual: {
    account_id: string | null;
    type: string | null;
    category_id: string | null;
    amount_bucket: string | null;
  };
  features: {
    has_location: boolean;
    fine_nearby_count: number;
    coarse_nearby_count: number;
    has_sequence_context: boolean;
    due_recurring_count: number;
    time_bucket: string | null;
    is_weekend: boolean;
    is_payday_window: boolean;
    has_merchant: boolean;
    is_cross_currency: boolean;
  };
  signal_attribution: {
    predicted_signals: Record<string, number> | null;
    actual_signals: Record<string, number> | null;
  };
  weights_state: {
    manual_confirmations: number;
    sms_confirmations: number;
    shifted_badges: string[];
  };
}

export interface GcpCloudLoggingEntry {
  logName: string;
  resource: {
    type: 'global';
    labels: {
      project_id: string;
    };
  };
  timestamp: string;
  severity: 'INFO';
  insertId: string;
  labels: {
    app: string;
    schema_version: string;
    model_version: string;
    event_type: string;
  };
  jsonPayload: TelemetryJsonPayload;
}

export interface GcpEntriesWriteRequest {
  logName: string;
  resource: {
    type: 'global';
    labels: {
      project_id: string;
    };
  };
  entries: GcpCloudLoggingEntry[];
}

export function bucketTelemetryAmount(amount: number | null | undefined): string | null {
  if (amount == null || !Number.isFinite(amount) || amount <= 0) return null;
  if (amount < 5) return '0_5';
  if (amount < 20) return '5_20';
  if (amount < 100) return '20_100';
  if (amount < 500) return '100_500';
  return '500_plus';
}

export function sanitizeSignalVector(
  vec?: Record<string, number> | null
): Record<string, number> | null {
  if (!vec || typeof vec !== 'object') return null;
  const out: Record<string, number> = {};
  let count = 0;
  for (const [k, v] of Object.entries(vec)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    out[k] = Math.round(Math.max(0, Math.min(1, v)) * 10000) / 10000;
    count += 1;
  }
  return count > 0 ? out : null;
}

function sanitizeProjectId(projectId?: string): string {
  const clean = (projectId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  return clean || 'YOUR_GCP_PROJECT';
}

/**
 * Builds a privacy-safe structured telemetry payload containing only IDs,
 * booleans, bucketed magnitudes, signal vectors, and latency metrics.
 * Never includes raw SMS bodies, notes, merchant strings, exact amounts, or GPS coordinates.
 */
export function buildTelemetryJsonPayload(input: PredictionTelemetryInput): TelemetryJsonPayload {
  const latency =
    input.latencyMs != null && Number.isFinite(input.latencyMs) && input.latencyMs >= 0
      ? Math.round(input.latencyMs * 100) / 100
      : null;

  return {
    schema_version: TELEMETRY_SCHEMA_VERSION,
    model_version: PREDICTION_MODEL_VERSION,
    event_id: input.id,
    event_type: input.eventType,
    device_id: input.deviceId || null,
    created_at: input.createdAt,
    latency_ms: latency,
    outcomes: {
      account_ok: input.accountOk,
      type_ok: input.typeOk,
      category_ok: input.categoryOk,
      amount_pill_ok: input.amountPillOk,
    },
    predicted: {
      account_id: input.predicted.accountId ?? null,
      type: input.predicted.type ?? null,
      category_id: input.predicted.categoryId ?? null,
      has_top_amount: Boolean(input.predicted.hasTopAmount),
      reason: input.predicted.reason ?? null,
    },
    actual: {
      account_id: input.actual.accountId ?? null,
      type: input.actual.type ?? null,
      category_id: input.actual.categoryId ?? null,
      amount_bucket: input.actual.amountBucket ?? null,
    },
    features: {
      has_location: Boolean(input.features.hasLocation),
      fine_nearby_count: Math.max(0, Math.round(input.features.fineNearbyCount || 0)),
      coarse_nearby_count: Math.max(0, Math.round(input.features.coarseNearbyCount || 0)),
      has_sequence_context: Boolean(input.features.hasSequenceContext),
      due_recurring_count: Math.max(0, Math.round(input.features.dueRecurringCount || 0)),
      time_bucket: input.features.timeBucket ?? null,
      is_weekend: Boolean(input.features.isWeekend),
      is_payday_window: Boolean(input.features.isPaydayWindow),
      has_merchant: Boolean(input.features.hasMerchant),
      is_cross_currency: Boolean(input.features.isCrossCurrency),
    },
    signal_attribution: {
      predicted_signals: sanitizeSignalVector(input.signalAttribution?.predictedSignals),
      actual_signals: sanitizeSignalVector(input.signalAttribution?.actualSignals),
    },
    weights_state: {
      manual_confirmations: Math.max(
        0,
        Math.round(input.activeWeightsSummary?.manualConfirmations || 0)
      ),
      sms_confirmations: Math.max(
        0,
        Math.round(input.activeWeightsSummary?.smsConfirmations || 0)
      ),
      shifted_badges: (input.activeWeightsSummary?.summaryBadges || []).slice(0, 8),
    },
  };
}

/**
 * Formats a telemetry event into a Google Cloud Logging REST v2 `LogEntry`
 * ready for `entries:write` or BigQuery log sink / NDJSON load.
 */
export function buildGcpCloudLoggingEntry(
  row: { id: string; createdAt: string; payload: TelemetryJsonPayload },
  projectId = 'YOUR_GCP_PROJECT'
): GcpCloudLoggingEntry {
  const proj = sanitizeProjectId(projectId);
  return {
    logName: `projects/${proj}/logs/${GCP_PREDICTION_LOG_ID}`,
    resource: {
      type: 'global',
      labels: {
        project_id: proj,
      },
    },
    timestamp: row.createdAt,
    severity: 'INFO',
    insertId: row.id,
    labels: {
      app: 'finn-mobile',
      schema_version: row.payload.schema_version || TELEMETRY_SCHEMA_VERSION,
      model_version: row.payload.model_version || PREDICTION_MODEL_VERSION,
      event_type: row.payload.event_type || 'manual_tx_saved',
    },
    jsonPayload: row.payload,
  };
}

export function buildGcpEntriesWriteRequest(
  entries: GcpCloudLoggingEntry[],
  projectId = 'YOUR_GCP_PROJECT'
): GcpEntriesWriteRequest {
  const proj = sanitizeProjectId(projectId);
  return {
    logName: `projects/${proj}/logs/${GCP_PREDICTION_LOG_ID}`,
    resource: {
      type: 'global',
      labels: {
        project_id: proj,
      },
    },
    entries,
  };
}
