import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  circularHourSimilarity,
  clusterMultiScaleLocation,
  computeCategoryLogAmountScores,
  computeShortHorizonSequenceSignal,
  detectDueRecurringPatterns,
  extractCalendarFeatures,
  parseFractionalHour,
} from '../src/db/prediction-features.ts';
import { predictManualTransactionMath } from '../src/db/prediction-scoring-math.ts';
import {
  bucketTelemetryAmount,
  buildGcpCloudLoggingEntry,
  buildGcpEntriesWriteRequest,
  buildTelemetryJsonPayload,
  GCP_PREDICTION_LOG_ID,
  PREDICTION_MODEL_VERSION,
  TELEMETRY_SCHEMA_VERSION,
} from '../src/db/prediction-telemetry-gcp-math.ts';

const ACCOUNTS = [
  {
    id: 'acc-card',
    name: 'TBC Card',
    type: 'checking',
    currency: 'GEL',
    initial_balance: 0,
    archived: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 'acc-cash',
    name: 'Cash Wallet',
    type: 'cash',
    currency: 'GEL',
    initial_balance: 0,
    archived: false,
    created_at: '2026-01-02T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
  },
];

const CATEGORIES = [
  { id: 'cat-transit', name: 'Public Transit', parent_id: null, kind: 'expense', is_system: true, archived: false },
  { id: 'cat-coffee', name: 'Coffee Shops & Cafes', parent_id: null, kind: 'expense', is_system: true, archived: false },
  { id: 'cat-groc', name: 'Groceries', parent_id: null, kind: 'expense', is_system: true, archived: false },
  { id: 'cat-shop', name: 'Shopping & Electronics', parent_id: null, kind: 'expense', is_system: true, archived: false },
  { id: 'cat-dine', name: 'Restaurants & Dining Out', parent_id: null, kind: 'expense', is_system: true, archived: false },
  { id: 'cat-taxi', name: 'Rideshare & Taxis', parent_id: null, kind: 'expense', is_system: true, archived: false },
];

function epochSec(iso) {
  return Math.floor(Date.parse(iso) / 1000);
}

describe('advanced prediction features & Google Cloud telemetry format', () => {
  it('eliminates hard bucket boundary cliffs and wraps midnight smoothly with circularHourSimilarity', () => {
    // 10:59 and 11:01 used to fall into hard-disjoint morning vs midday buckets (0 similarity)
    const h1059 = parseFractionalHour('10:59:00');
    const h1101 = parseFractionalHour('11:01:00');
    const boundarySim = circularHourSimilarity(h1059, h1101);
    assert.ok(boundarySim > 0.999, `Expected >0.999 across 10:59/11:01, got ${boundarySim}`);

    // Midnight wrap: 23:50 and 00:10 are only 20 minutes apart
    const h2350 = parseFractionalHour('23:50:00');
    const h0010 = parseFractionalHour('00:10:00');
    const midnightSim = circularHourSimilarity(h2350, h0010);
    assert.ok(midnightSim > 0.98, `Expected >0.98 across midnight wrap, got ${midnightSim}`);

    // Opposite side of day (12 hours apart) approaches 0
    const oppositeSim = circularHourSimilarity(9, 21);
    assert.ok(oppositeSim < 0.001);
  });

  it('uses coarse (25m..250m] location tier when indoor GPS drift misses the 25m fine radius', () => {
    const now = epochSec('2026-12-30T14:00:00Z');
    // Mall anchor at (41.7150, 44.8270); drifted indoor fix ~115m north at (41.71603, 44.8270)
    const history = [
      // Global baseline favors Groceries elsewhere (6 txns far away)
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `far-${i}`,
        account_id: 'acc-card',
        type: 'expense',
        amount: 35,
        category_id: 'cat-groc',
        category_name: 'Groceries',
        date: `2026-12-${10 + i}`,
        time: '14:00:00',
        timestamp_unix: now - (i + 2) * 86400,
        payee: 'Carrefour',
        latitude: 41.78,
        longitude: 44.75,
      })),
      // 4 Shopping visits inside the mall ~115m away from current drifted GPS fix
      ...Array.from({ length: 4 }, (_, i) => ({
        id: `mall-${i}`,
        account_id: 'acc-card',
        type: 'expense',
        amount: 80 + i * 10,
        category_id: 'cat-shop',
        category_name: 'Shopping & Electronics',
        date: `2026-12-${20 + i}`,
        time: '14:15:00',
        timestamp_unix: now - (i + 1) * 86400,
        payee: 'Galleria Store',
        latitude: 41.715,
        longitude: 44.827,
      })),
    ];

    const clusters = clusterMultiScaleLocation(history, 41.71603, 44.827);
    assert.equal(clusters.fine.length, 0);
    assert.equal(clusters.coarse.length, 4);

    const pred = predictManualTransactionMath({
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections: [],
      nowDateYmd: '2026-12-30',
      nowTimeStr: '14:10:00',
      nowEpochSec: now,
      latitude: 41.71603,
      longitude: 44.827,
      locationGuessEnabled: true,
    });

    assert.equal(pred.nearbyCount, 0);
    assert.equal(pred.coarseNearbyCount, 4);
    assert.equal(pred.categoryId, 'cat-shop');
    assert.ok((pred.signalVectors.category['cat-shop'].coarseLocation || 0) > 0.9);
  });

  it('separates variable-price categories via Gaussian log-amount magnitude density on unseen numbers', () => {
    const now = epochSec('2026-12-30T12:00:00Z');
    const history = [
      // Transit: ~1.00 GEL x 4
      ...([1.0, 1.0, 1.5, 1.0]).map((amt, i) => ({
        id: `tr-${i}`,
        account_id: 'acc-card',
        type: 'expense',
        amount: amt,
        category_id: 'cat-transit',
        category_name: 'Public Transit',
        date: '2026-12-20',
        time: '12:00:00',
        timestamp_unix: now - (i + 1) * 86400,
        payee: null,
        latitude: null,
        longitude: null,
      })),
      // Electronics/Shopping: 180..320 GEL x 3 (never exact 245 GEL!)
      ...([180, 290, 340]).map((amt, i) => ({
        id: `sh-${i}`,
        account_id: 'acc-card',
        type: 'expense',
        amount: amt,
        category_id: 'cat-shop',
        category_name: 'Shopping & Electronics',
        date: '2026-12-22',
        time: '12:00:00',
        timestamp_unix: now - (i + 1) * 86400,
        payee: null,
        latitude: null,
        longitude: null,
      })),
    ];

    const validIds = new Set(['cat-transit', 'cat-shop']);
    const scoresFor245 = computeCategoryLogAmountScores({
      history,
      accountId: 'acc-card',
      type: 'expense',
      validCategoryIds: validIds,
      targetAmount: 245,
      nowEpochSec: now,
    });

    assert.equal(scoresFor245.get('cat-shop'), 1);
    assert.equal(scoresFor245.get('cat-transit') ?? 0, 0);
  });

  it('boosts Cash account after recent ATM withdrawal and learns <=90m category transitions', () => {
    const now = epochSec('2026-12-30T21:30:00Z');
    // Historical pattern: Dining -> Taxi within 45 minutes (3 past evenings), plus an ATM withdrawal 20m ago
    const base1 = epochSec('2026-12-10T20:00:00Z');
    const base2 = epochSec('2026-12-17T20:15:00Z');
    const base3 = epochSec('2026-12-24T20:30:00Z');
    const history = [
      { id: 'd1', account_id: 'acc-card', type: 'expense', amount: 65, category_id: 'cat-dine', category_name: 'Restaurants & Dining Out', date: '2026-12-10', time: '20:00:00', timestamp_unix: base1, payee: 'Bistro', latitude: null, longitude: null },
      { id: 't1', account_id: 'acc-card', type: 'expense', amount: 14, category_id: 'cat-taxi', category_name: 'Rideshare & Taxis', date: '2026-12-10', time: '20:40:00', timestamp_unix: base1 + 40 * 60, payee: 'Bolt', latitude: null, longitude: null },
      { id: 'd2', account_id: 'acc-card', type: 'expense', amount: 72, category_id: 'cat-dine', category_name: 'Restaurants & Dining Out', date: '2026-12-17', time: '20:15:00', timestamp_unix: base2, payee: 'Bistro', latitude: null, longitude: null },
      { id: 't2', account_id: 'acc-card', type: 'expense', amount: 16, category_id: 'cat-taxi', category_name: 'Rideshare & Taxis', date: '2026-12-17', time: '20:50:00', timestamp_unix: base2 + 35 * 60, payee: 'Bolt', latitude: null, longitude: null },
      { id: 'd3', account_id: 'acc-card', type: 'expense', amount: 58, category_id: 'cat-dine', category_name: 'Restaurants & Dining Out', date: '2026-12-24', time: '20:30:00', timestamp_unix: base3, payee: 'Bistro', latitude: null, longitude: null },
      { id: 't3', account_id: 'acc-card', type: 'expense', amount: 15, category_id: 'cat-taxi', category_name: 'Rideshare & Taxis', date: '2026-12-24', time: '21:10:00', timestamp_unix: base3 + 40 * 60, payee: 'Bolt', latitude: null, longitude: null },
      // Tonight: Dining 35 min ago + ATM Cash Withdrawal 15 min ago
      { id: 'd-now', account_id: 'acc-card', type: 'expense', amount: 70, category_id: 'cat-dine', category_name: 'Restaurants & Dining Out', date: '2026-12-30', time: '20:55:00', timestamp_unix: now - 35 * 60, payee: 'Bistro', latitude: null, longitude: null },
      { id: 'atm-now', account_id: 'acc-card', type: 'expense', amount: 100, category_id: null, category_name: null, date: '2026-12-30', time: '21:15:00', timestamp_unix: now - 15 * 60, payee: 'TBC ATM Cash Withdrawal', latitude: null, longitude: null },
    ];

    const seq = computeShortHorizonSequenceSignal({
      history,
      nowEpochSec: now,
      targetType: 'expense',
      validCategoryIds: new Set(CATEGORIES.map((c) => c.id)),
    });

    assert.equal(seq.hasRecentActivity, true);
    assert.ok(seq.cashAccountBoost > 0.65);
    assert.equal(seq.categoryScores.get('cat-taxi'), 1);
  });

  it('detects implicit weekly (7d) and biweekly (14d) recurring payments in addition to monthly', () => {
    const history = [
      // Weekly gym/trainer every 7 days: Dec 2, Dec 9, Dec 16, Dec 23 -> due Dec 30
      ...(['2026-12-02', '2026-12-09', '2026-12-16', '2026-12-23']).map((d, i) => ({
        id: `wk-${i}`,
        account_id: 'acc-card',
        type: 'expense',
        amount: 45,
        category_id: 'cat-coffee',
        category_name: 'Weekly Session',
        date: d,
        time: '10:00:00',
        timestamp_unix: epochSec(`${d}T10:00:00Z`),
        payee: 'Coach Studio',
        latitude: null,
        longitude: null,
      })),
      // Biweekly cleaner every 14 days: Nov 18, Dec 2, Dec 16 -> due Dec 30
      ...(['2026-11-18', '2026-12-02', '2026-12-16']).map((d, i) => ({
        id: `bw-${i}`,
        account_id: 'acc-card',
        type: 'expense',
        amount: 90,
        category_id: 'cat-shop',
        category_name: 'Home Cleaning',
        date: d,
        time: '11:00:00',
        timestamp_unix: epochSec(`${d}T11:00:00Z`),
        payee: 'CleanPro',
        latitude: null,
        longitude: null,
      })),
    ];

    const cal = extractCalendarFeatures('2026-12-30', '10:30:00', [1, 15, 30]);
    const due = detectDueRecurringPatterns(history, [], cal, '2026-12-30');
    const payees = due.map((m) => m.payee);
    assert.ok(payees.includes('Coach Studio'), 'Expected weekly recurring pattern to be detected');
    assert.ok(payees.includes('CleanPro'), 'Expected biweekly recurring pattern to be detected');
  });

  it('builds Google Cloud Logging v2 LogEntry payloads with strict privacy bucketing and zero raw PII', () => {
    assert.equal(bucketTelemetryAmount(3.5), '0_5');
    assert.equal(bucketTelemetryAmount(14.9), '5_20');
    assert.equal(bucketTelemetryAmount(75), '20_100');
    assert.equal(bucketTelemetryAmount(250), '100_500');
    assert.equal(bucketTelemetryAmount(1200), '500_plus');

    const payload = buildTelemetryJsonPayload({
      id: 'evt-123',
      createdAt: '2026-12-30T15:00:00.000Z',
      deviceId: 'dev-abc',
      eventType: 'manual_tx_saved',
      accountOk: true,
      typeOk: true,
      categoryOk: false,
      amountPillOk: true,
      latencyMs: 3.456,
      predicted: {
        accountId: 'acc-card',
        type: 'expense',
        categoryId: 'cat-groc',
        hasTopAmount: true,
        reason: 'Nearby area',
      },
      actual: {
        accountId: 'acc-card',
        type: 'expense',
        categoryId: 'cat-coffee',
        amountBucket: bucketTelemetryAmount(12.5),
      },
      features: {
        hasLocation: true,
        fineNearbyCount: 0,
        coarseNearbyCount: 4,
        hasSequenceContext: true,
        dueRecurringCount: 1,
        timeBucket: 'afternoon',
        isWeekend: false,
        isPaydayWindow: true,
        hasMerchant: true,
        isCrossCurrency: false,
      },
      signalAttribution: {
        predictedSignals: { recency: 1, coarseLocation: 0.42 },
        actualSignals: { recency: 0.65, coarseLocation: 1 },
      },
      activeWeightsSummary: {
        manualConfirmations: 12,
        smsConfirmations: 19,
        summaryBadges: ['Cat Area +22%'],
      },
    });

    const entry = buildGcpCloudLoggingEntry(
      { id: 'evt-123', createdAt: payload.created_at, payload },
      'finn-analytics-prod'
    );
    assert.equal(entry.logName, `projects/finn-analytics-prod/logs/${GCP_PREDICTION_LOG_ID}`);
    assert.equal(entry.severity, 'INFO');
    assert.equal(entry.insertId, 'evt-123');
    assert.equal(entry.labels.schema_version, TELEMETRY_SCHEMA_VERSION);
    assert.equal(entry.labels.model_version, PREDICTION_MODEL_VERSION);
    assert.equal(entry.jsonPayload.latency_ms, 3.46);
    assert.equal(entry.jsonPayload.actual.amount_bucket, '5_20');
    assert.equal(entry.jsonPayload.features.coarse_nearby_count, 4);

    const batchReq = buildGcpEntriesWriteRequest([entry], 'finn-analytics-prod');
    assert.equal(batchReq.entries.length, 1);
    assert.equal(batchReq.resource.labels.project_id, 'finn-analytics-prod');
  });
});
