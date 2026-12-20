import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  detectDueRecurringPatterns,
  detectPaydayDays,
  extractCalendarFeatures,
  merchantTokenOverlap,
  recencyWeight,
} from '../src/db/prediction-features.ts';
import {
  predictManualTransactionMath,
  scoreSmsCategoryMath,
} from '../src/db/prediction-scoring-math.ts';

const ACCOUNTS = [
  {
    id: 'acc-tbc',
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
    name: 'Cash',
    type: 'cash',
    currency: 'GEL',
    initial_balance: 0,
    archived: false,
    created_at: '2026-01-02T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
  },
];

const CATEGORIES = [
  { id: 'cat-coffee', name: 'Coffee Shops & Cafes', parent_id: 'cat-food', kind: 'expense', is_system: true, archived: false },
  { id: 'cat-groceries', name: 'Groceries', parent_id: 'cat-food', kind: 'expense', is_system: true, archived: false },
  { id: 'cat-rent', name: 'Rent & Mortgage', parent_id: 'cat-housing', kind: 'expense', is_system: true, archived: false },
  { id: 'cat-ent', name: 'Entertainment & Leisure', parent_id: null, kind: 'expense', is_system: true, archived: false },
  { id: 'cat-other', name: 'Other', parent_id: null, kind: 'expense', is_system: true, archived: false },
  { id: 'cat-salary', name: 'Salary & Wages', parent_id: 'cat-income', kind: 'income', is_system: true, archived: false },
];

function epochSec(iso) {
  return Math.floor(Date.parse(iso) / 1000);
}

describe('prediction-features & weighted scoring pipeline', () => {
  it('applies exponential recency decay so recent usage beats stale higher counts', () => {
    const now = epochSec('2026-12-20T09:00:00Z');
    assert.ok(recencyWeight(now - 86400, now) > 0.95);
    assert.ok(Math.abs(recencyWeight(now - 30 * 86400, now) - 0.5) < 0.01);

    // 4 stale txns (120d ago) on acc-cash vs 2 recent txns (1d ago) on acc-tbc
    const history = [
      ...Array.from({ length: 4 }, (_, i) => ({
        id: `old-${i}`,
        account_id: 'acc-cash',
        type: 'expense',
        amount: 10,
        category_id: 'cat-groceries',
        category_name: 'Groceries',
        date: '2026-08-20',
        time: '09:00:00',
        timestamp_unix: now - (122 - i) * 86400,
        payee: 'Old Shop',
        latitude: null,
        longitude: null,
      })),
      {
        id: 'new-1',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 8,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-19',
        time: '09:10:00',
        timestamp_unix: now - 86400,
        payee: 'Shavi',
        latitude: null,
        longitude: null,
      },
      {
        id: 'new-2',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 8,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-18',
        time: '09:20:00',
        timestamp_unix: now - 2 * 86400,
        payee: 'Shavi',
        latitude: null,
        longitude: null,
      },
    ];

    const res = predictManualTransactionMath({
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections: [],
      nowDateYmd: '2026-12-20',
      nowTimeStr: '09:15:00',
      nowEpochSec: now,
      latitude: null,
      longitude: null,
      locationGuessEnabled: true,
    });

    assert.equal(res.accountId, 'acc-tbc');
    assert.equal(res.categoryId, 'cat-coffee');
  });

  it('uses location cluster (>= 3 txns within 20m) and generates per-cluster Top-N amount pills', () => {
    const now = epochSec('2026-12-20T14:00:00Z');
    const history = [
      // General dominant history on acc-tbc
      ...Array.from({ length: 6 }, (_, i) => ({
        id: `gen-${i}`,
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 45,
        category_id: 'cat-groceries',
        category_name: 'Groceries',
        date: '2026-12-15',
        time: '14:00:00',
        timestamp_unix: now - (i + 1) * 86400,
        payee: 'Goodwill',
        latitude: 41.75,
        longitude: 44.85,
      })),
      // 3 nearby txns at cafe on acc-cash (modes 12.50 & 18.00, median 12.50)
      {
        id: 'loc-1',
        account_id: 'acc-cash',
        type: 'expense',
        amount: 12.5,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-18',
        time: '14:00:00',
        timestamp_unix: now - 2 * 86400,
        payee: 'Cafe',
        latitude: 41.7151,
        longitude: 44.8271,
      },
      {
        id: 'loc-2',
        account_id: 'acc-cash',
        type: 'expense',
        amount: 12.5,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-17',
        time: '14:00:00',
        timestamp_unix: now - 3 * 86400,
        payee: 'Cafe',
        latitude: 41.71512,
        longitude: 44.82711,
      },
      {
        id: 'loc-3',
        account_id: 'acc-cash',
        type: 'expense',
        amount: 18,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-16',
        time: '14:00:00',
        timestamp_unix: now - 4 * 86400,
        payee: 'Cafe',
        latitude: 41.71511,
        longitude: 44.82709,
      },
    ];

    const res = predictManualTransactionMath({
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections: [],
      nowDateYmd: '2026-12-20',
      nowTimeStr: '14:05:00',
      nowEpochSec: now,
      latitude: 41.71511,
      longitude: 44.8271,
      locationGuessEnabled: true,
    });

    assert.equal(res.nearbyCount, 3);
    assert.equal(res.accountId, 'acc-cash');
    assert.equal(res.categoryId, 'cat-coffee');
    assert.equal(res.topAmounts[0].source, 'location');
    assert.equal(res.topAmounts[0].amount, 12.5);
  });

  it('detects implicit monthly recurring bills near day_of_month and surfaces exact pill', () => {
    const now = epochSec('2026-12-05T10:00:00Z');
    const history = [
      {
        id: 'r-oct',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 1500,
        category_id: 'cat-rent',
        category_name: 'Rent & Mortgage',
        date: '2026-10-05',
        time: '10:00:00',
        timestamp_unix: epochSec('2026-10-05T10:00:00Z'),
        payee: 'Landlord',
        latitude: null,
        longitude: null,
      },
      {
        id: 'r-nov',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 1500,
        category_id: 'cat-rent',
        category_name: 'Rent & Mortgage',
        date: '2026-11-04',
        time: '10:30:00',
        timestamp_unix: epochSec('2026-11-04T10:30:00Z'),
        payee: 'Landlord',
        latitude: null,
        longitude: null,
      },
    ];

    const cal = extractCalendarFeatures('2026-12-05', '10:00:00', [1, 15, 30]);
    const due = detectDueRecurringPatterns(history, [], cal, '2026-12-05');
    assert.equal(due.length, 1);
    assert.equal(due[0].amount, 1500);
    assert.equal(due[0].payee, 'Landlord');

    const pred = predictManualTransactionMath({
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections: [],
      nowDateYmd: '2026-12-05',
      nowTimeStr: '10:00:00',
      nowEpochSec: now,
      latitude: null,
      longitude: null,
      locationGuessEnabled: false,
    });
    assert.equal(pred.categoryId, 'cat-rent');
    assert.equal(pred.topAmounts[0].source, 'recurring');
    assert.equal(pred.topAmounts[0].amount, 1500);
  });

  it('uses time-of-day buckets and calendar flags (is_weekend, is_payday_window)', () => {
    const now = epochSec('2026-12-19T20:00:00Z'); // Saturday evening, payday learned on 18th
    const history = [
      // Learned payday on the 18th
      {
        id: 'sal-1',
        account_id: 'acc-tbc',
        type: 'income',
        amount: 5000,
        category_id: 'cat-salary',
        category_name: 'Salary & Wages',
        date: '2026-10-18',
        time: '12:00:00',
        timestamp_unix: epochSec('2026-10-18T12:00:00Z'),
        payee: 'Employer',
        latitude: null,
        longitude: null,
      },
      {
        id: 'sal-2',
        account_id: 'acc-tbc',
        type: 'income',
        amount: 5000,
        category_id: 'cat-salary',
        category_name: 'Salary & Wages',
        date: '2026-11-18',
        time: '12:00:00',
        timestamp_unix: epochSec('2026-11-18T12:00:00Z'),
        payee: 'Employer',
        latitude: null,
        longitude: null,
      },
      // Weekday morning coffee (2x)
      {
        id: 'm1',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 9,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-14',
        time: '08:30:00',
        timestamp_unix: epochSec('2026-12-14T08:30:00Z'),
        payee: 'Coffee',
        latitude: null,
        longitude: null,
      },
      {
        id: 'm2',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 9,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-15',
        time: '08:45:00',
        timestamp_unix: epochSec('2026-12-15T08:45:00Z'),
        payee: 'Coffee',
        latitude: null,
        longitude: null,
      },
      // Weekend evening entertainment (2x)
      {
        id: 'e1',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 60,
        category_id: 'cat-ent',
        category_name: 'Entertainment & Leisure',
        date: '2026-12-12',
        time: '20:15:00',
        timestamp_unix: epochSec('2026-12-12T20:15:00Z'),
        payee: 'Cavea',
        latitude: null,
        longitude: null,
      },
      {
        id: 'e2',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 60,
        category_id: 'cat-ent',
        category_name: 'Entertainment & Leisure',
        date: '2026-12-05',
        time: '19:45:00',
        timestamp_unix: epochSec('2026-12-05T19:45:00Z'),
        payee: 'Cavea',
        latitude: null,
        longitude: null,
      },
    ];

    const paydays = detectPaydayDays(history);
    assert.deepEqual(paydays, [18]);

    const predSatEvening = predictManualTransactionMath({
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections: [],
      nowDateYmd: '2026-12-19', // Saturday, 1 day after payday 18
      nowTimeStr: '20:00:00',
      nowEpochSec: now,
      latitude: null,
      longitude: null,
      locationGuessEnabled: false,
      lockedAccountId: 'acc-tbc',
      lockedType: 'expense',
    });

    assert.equal(predSatEvening.calendar.isWeekend, true);
    assert.equal(predSatEvening.calendar.isPaydayWindow, true);
    assert.equal(predSatEvening.categoryId, 'cat-ent');
  });

  it('runs dedicated SMS category scoring with fuzzy merchant tokens and correction feedback', () => {
    assert.ok(merchantTokenOverlap('Goodwill Vake', 'Goodwill Saburtalo') >= 0.5);

    const smsTs = epochSec('2026-12-20T18:00:00Z');
    const history = [
      {
        id: 'h1',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 35,
        category_id: 'cat-groceries',
        category_name: 'Groceries',
        date: '2026-12-18',
        time: '18:30:00',
        timestamp_unix: smsTs - 2 * 86400,
        payee: 'Goodwill Saburtalo',
        latitude: null,
        longitude: null,
      },
    ];

    // Fuzzy token overlap matches Goodwill Vake -> Groceries even without keyword rule
    const fuzzyRes = scoreSmsCategoryMath({
      accountId: 'acc-tbc',
      type: 'expense',
      amount: 42,
      merchant: 'Goodwill Vake',
      kind: 'card_payment',
      dateYmd: '2026-12-20',
      timeStr: '18:00:00',
      smsEpochSec: smsTs,
      latitude: null,
      longitude: null,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections: [],
      keywordCategoryId: null,
    });
    assert.equal(fuzzyRes.categoryId, 'cat-groceries');

    // User previously corrected "Wolt" SMS from Groceries -> Entertainment
    const corrRes = scoreSmsCategoryMath({
      accountId: 'acc-tbc',
      type: 'expense',
      amount: 22,
      merchant: 'Wolt',
      kind: 'card_payment',
      dateYmd: '2026-12-20',
      timeStr: '19:00:00',
      smsEpochSec: smsTs,
      latitude: null,
      longitude: null,
      categories: CATEGORIES,
      history: [],
      explicitRecurring: [],
      corrections: [
        {
          id: 'c1',
          source: 'sms_suggestion',
          field: 'category',
          predicted_value: 'cat-groceries',
          corrected_value: 'cat-ent',
          context_json: JSON.stringify({ merchant: 'Wolt' }),
          transaction_id: null,
          sms_suggestion_id: 's1',
          created_at: '2026-12-19T19:00:00Z',
        },
      ],
      keywordCategoryId: 'cat-groceries',
    });
    assert.equal(corrRes.categoryId, 'cat-ent');
    assert.equal(corrRes.reason, 'correction_feedback');
  });
});
