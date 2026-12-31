import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  predictManualTransactionMath,
  scoreSmsCategoryMath,
} from '../src/db/prediction-scoring-math.ts';
import {
  DEFAULT_MANUAL_WEIGHTS,
  DEFAULT_SMS_CATEGORY_WEIGHTS,
  learnPersonalizedWeights,
} from '../src/db/prediction-weights-math.ts';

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
  { id: 'cat-shop', name: 'Shopping & Electronics', parent_id: null, kind: 'expense', is_system: true, archived: false },
  { id: 'cat-ent', name: 'Entertainment & Leisure', parent_id: null, kind: 'expense', is_system: true, archived: false },
  { id: 'cat-other', name: 'Other', parent_id: null, kind: 'expense', is_system: true, archived: false },
];

function epochSec(iso) {
  return Math.floor(Date.parse(iso) / 1000);
}

describe('personalized prediction weight adaptation (corrections + SMS data)', () => {
  it('boosts reliable signals and dampens misleading signals from user corrections to flip ambiguous predictions', () => {
    const now = epochSec('2026-12-30T13:00:00Z');

    // Ambiguous conflict: at GPS (41.715, 44.827) user bought Coffee 3x (at 10 & 12 GEL),
    // while elsewhere on same account user bought Groceries 4x at exact amount 15.00 GEL.
    // Under baseline weights, amount (3.2) beats location (2.6) when typing 15.00 at the cafe!
    const history = [
      ...Array.from({ length: 4 }, (_, i) => ({
        id: `groc-${i}`,
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 15,
        category_id: 'cat-groceries',
        category_name: 'Groceries',
        date: '2026-12-22',
        time: '19:00:00',
        timestamp_unix: now - (i + 2) * 86400,
        payee: 'Spar',
        latitude: 41.79,
        longitude: 44.89,
      })),
      ...Array.from({ length: 3 }, (_, i) => ({
        id: `cafe-${i}`,
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 11,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-24',
        time: '13:00:00',
        timestamp_unix: now - (i + 1) * 86400,
        payee: 'Shavi',
        latitude: 41.7151,
        longitude: 44.8271,
      })),
    ];

    const baseRes = predictManualTransactionMath({
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections: [],
      nowDateYmd: '2026-12-30',
      nowTimeStr: '13:05:00',
      nowEpochSec: now,
      latitude: 41.7151,
      longitude: 44.8271,
      locationGuessEnabled: true,
      lockedAccountId: 'acc-tbc',
      lockedType: 'expense',
      typedAmount: 15,
    });
    assert.equal(baseRes.categoryId, 'cat-groceries');

    // User corrected amount-driven guesses to location-backed category 5 times across different spots/times
    const corrections = Array.from({ length: 5 }, (_, i) => ({
      id: `corr-${i}`,
      source: 'manual_add',
      field: 'category',
      predicted_value: 'cat-shop',
      corrected_value: 'cat-ent',
      context_json: JSON.stringify({
        accountId: 'acc-cash', // different account/time so only learned feature weights apply here
        timeBucket: 'night',
        amount: 99,
        predSignals: { amount: 1.0, location: 0.0, recency: 0.4 },
        actualSignals: { amount: 0.0, location: 1.0, recency: 0.3 },
      }),
      transaction_id: null,
      sms_suggestion_id: null,
      created_at: new Date((now - (i + 1) * 86400) * 1000).toISOString(),
    }));

    const profile = learnPersonalizedWeights({
      corrections,
      history,
      smsHistory: [],
      nowEpochSec: now,
    });

    assert.ok(profile.manual.category.location > DEFAULT_MANUAL_WEIGHTS.category.location * 1.4);
    assert.ok(profile.manual.category.amount < DEFAULT_MANUAL_WEIGHTS.category.amount * 0.7);

    const personalizedRes = predictManualTransactionMath({
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections,
      nowDateYmd: '2026-12-30',
      nowTimeStr: '13:05:00',
      nowEpochSec: now,
      latitude: 41.7151,
      longitude: 44.8271,
      locationGuessEnabled: true,
      lockedAccountId: 'acc-tbc',
      lockedType: 'expense',
      typedAmount: 15,
      weights: profile.manual,
    });
    assert.equal(personalizedRes.categoryId, 'cat-coffee');
  });

  it('calibrates SMS category weights from SMS ground-truth when static keyword rules disagree with user habits', () => {
    const now = epochSec('2026-12-30T18:00:00Z');

    // User repeatedly categorized SMS merchants differently from static keywordRule
    const smsHistory = Array.from({ length: 6 }, (_, i) => ({
      id: `sms-${i}`,
      accountId: 'acc-tbc',
      type: 'expense',
      amount: 18,
      merchant: 'Spar Cafe Corner',
      ruleId: 'T2_CARD',
      status: 'accepted',
      categoryId: 'cat-coffee',
      predictedCategoryId: 'cat-groceries',
      keywordCategoryId: 'cat-groceries', // keyword "spar" guessed groceries, user chose coffee
      smsEpochSec: now - (i + 1) * 86400,
      hasLocation: false,
    }));

    const profile = learnPersonalizedWeights({
      corrections: [],
      history: [],
      smsHistory,
      nowEpochSec: now,
    });

    assert.ok(profile.smsCategory.keywordRule < DEFAULT_SMS_CATEGORY_WEIGHTS.keywordRule * 0.75);
    assert.ok(profile.smsCategory.exactPayee > DEFAULT_SMS_CATEGORY_WEIGHTS.exactPayee);
    assert.ok(
      profile.smsCategory.correctionMemory > DEFAULT_SMS_CATEGORY_WEIGHTS.correctionMemory
    );
  });

  it('discounts pure auto-SMS account recency on Manual Add so manual Cash account is not drowned out', () => {
    const now = epochSec('2026-12-30T15:00:00Z');

    // 12 auto-accepted SMS card swipes on acc-tbc (0 manual), vs 4 manual entries on acc-cash
    const history = [
      ...Array.from({ length: 12 }, (_, i) => ({
        id: `sms-txn-${i}`,
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 20,
        category_id: 'cat-groceries',
        category_name: 'Groceries',
        date: '2026-12-28',
        time: '15:00:00',
        timestamp_unix: now - (i + 1) * 3600,
        payee: 'Goodwill',
        latitude: null,
        longitude: null,
        is_sms_auto: true,
        sms_merchant: 'Goodwill',
      })),
      ...Array.from({ length: 5 }, (_, i) => ({
        id: `cash-txn-${i}`,
        account_id: 'acc-cash',
        type: 'expense',
        amount: 10,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-28',
        time: '15:00:00',
        timestamp_unix: now - (i + 2) * 3600,
        payee: 'Bakery',
        latitude: null,
        longitude: null,
        is_sms_auto: false,
      })),
    ];

    const profile = learnPersonalizedWeights({
      corrections: [
        {
          id: 'acc-c1',
          source: 'manual_add',
          field: 'account',
          predicted_value: 'acc-tbc',
          corrected_value: 'acc-cash',
          context_json: JSON.stringify({ timeBucket: 'afternoon', isWeekend: false }),
          transaction_id: null,
          sms_suggestion_id: null,
          created_at: new Date((now - 3600) * 1000).toISOString(),
        },
      ],
      history,
      smsHistory: [],
      activeAccountIds: ['acc-tbc', 'acc-cash'],
      nowEpochSec: now,
    });

    assert.ok(profile.accountRecencyScale['acc-tbc'] < 0.55);
    assert.equal(profile.accountRecencyScale['acc-cash'], 1.0);

    const pred = predictManualTransactionMath({
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections: [],
      nowDateYmd: '2026-12-30',
      nowTimeStr: '15:10:00',
      nowEpochSec: now,
      latitude: null,
      longitude: null,
      locationGuessEnabled: false,
      weights: profile.manual,
      accountRecencyScale: profile.accountRecencyScale,
      accountBias: profile.accountBias,
    });

    assert.equal(pred.accountId, 'acc-cash');
  });

  it('cross-pollinates matched SMS merchants and amount corrections into Manual Add & SMS scoring', () => {
    const now = epochSec('2026-12-30T11:00:00Z');

    // Manual txn had generic payee "lunch", linked via matched_existing to bank SMS merchant "TAMARIND TBILISI"
    const history = [
      {
        id: 'm-1',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 8,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-26',
        time: '11:00:00',
        timestamp_unix: now - 3 * 86400,
        payee: 'morning cup',
        sms_merchant: 'Shavi Coffee Roasters',
        latitude: null,
        longitude: null,
      },
      {
        id: 'm-2',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 8,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-27',
        time: '11:00:00',
        timestamp_unix: now - 2 * 86400,
        payee: 'morning cup',
        sms_merchant: 'Shavi Coffee Roasters',
        latitude: null,
        longitude: null,
      },
      {
        id: 'm-3',
        account_id: 'acc-tbc',
        type: 'expense',
        amount: 9.5,
        category_id: 'cat-coffee',
        category_name: 'Coffee Shops & Cafes',
        date: '2026-12-29',
        time: '11:00:00',
        timestamp_unix: now - 86400,
        payee: 'morning cup',
        sms_merchant: 'Shavi Coffee Roasters',
        latitude: null,
        longitude: null,
      },
    ];

    // Price rose from 8.00 -> 9.50 and user corrected top pill 8.00 -> 9.50
    const amountCorrections = [
      {
        id: 'ac-1',
        source: 'manual_add',
        field: 'amount',
        predicted_value: '8.00',
        corrected_value: '9.50',
        context_json: JSON.stringify({ accountId: 'acc-tbc', type: 'expense' }),
        transaction_id: 'm-3',
        sms_suggestion_id: null,
        created_at: new Date((now - 86400) * 1000).toISOString(),
      },
    ];

    // Typing "Shavi" on Manual Add matches `sms_merchant` and surfaces 9.50 ahead of stale 8.00!
    const manualRes = predictManualTransactionMath({
      accounts: ACCOUNTS,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections: amountCorrections,
      nowDateYmd: '2026-12-30',
      nowTimeStr: '11:05:00',
      nowEpochSec: now,
      latitude: null,
      longitude: null,
      locationGuessEnabled: false,
      lockedAccountId: 'acc-tbc',
      lockedType: 'expense',
      typedPayee: 'Shavi',
    });
    assert.equal(manualRes.categoryId, 'cat-coffee');
    assert.equal(manualRes.topAmounts[0].amount, 9.5);

    // Incoming SMS for "Shavi Coffee Roasters" matches `sms_merchant` even though `txn.payee` was "morning cup"
    const smsRes = scoreSmsCategoryMath({
      accountId: 'acc-tbc',
      type: 'expense',
      amount: 9.5,
      merchant: 'Shavi Coffee Roasters',
      kind: 'card_payment',
      dateYmd: '2026-12-30',
      timeStr: '11:10:00',
      smsEpochSec: now,
      latitude: null,
      longitude: null,
      categories: CATEGORIES,
      history,
      explicitRecurring: [],
      corrections: [],
      keywordCategoryId: null,
    });
    assert.equal(smsRes.categoryId, 'cat-coffee');
    assert.equal(smsRes.reason, 'payee_history');
  });

  it('keeps all learned weights strictly finite and bounded under extreme correction inputs', () => {
    const now = epochSec('2026-12-30T12:00:00Z');
    const extreme = Array.from({ length: 100 }, (_, i) => ({
      id: `ex-${i}`,
      source: 'manual_add',
      field: 'category',
      predicted_value: 'cat-groceries',
      corrected_value: 'cat-coffee',
      context_json: JSON.stringify({
        predSignals: { amount: 1, location: 0, time: 1, calendar: 1, recurring: 1, payee: 0 },
        actualSignals: { amount: 0, location: 1, time: 0, calendar: 0, recurring: 0, payee: 1 },
      }),
      transaction_id: null,
      sms_suggestion_id: null,
      created_at: new Date(now * 1000).toISOString(),
    }));

    const profile = learnPersonalizedWeights({
      corrections: extreme,
      history: [],
      smsHistory: [],
      nowEpochSec: now,
    });

    for (const group of Object.values(profile.manual)) {
      for (const val of Object.values(group)) {
        assert.ok(Number.isFinite(val) && val > 0);
      }
    }
    for (const val of Object.values(profile.smsCategory)) {
      assert.ok(Number.isFinite(val) && val > 0);
    }
    assert.ok(profile.manual.category.location <= DEFAULT_MANUAL_WEIGHTS.category.location * 2.41);
    assert.ok(profile.manual.category.amount >= DEFAULT_MANUAL_WEIGHTS.category.amount * 0.34);
  });
});
