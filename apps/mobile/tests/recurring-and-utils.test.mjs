import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  advanceRecurringDate,
  computeNextDueDate,
  formatRecurrenceSummary,
  isRecurringOccurrenceDueNow,
} from '../src/db/recurring-schedule.ts';
import {
  addCalendarDays,
  computeTimestampUnix,
  isValidTimezoneOffset,
  isValidYmd,
  normalizeTimeString,
} from '../src/utils/datetime.ts';
import { formatMoney, isPrefilledZero, round2 } from '../src/utils/format.ts';
import {
  currencyFromCountry,
  currencyFromLocale,
  deduceSuggestedCurrencies,
} from '../src/constants/currencies.ts';
import { buildFallbackRates, convertToBaseCurrency } from '../src/services/fx-math.ts';
import {
  buildCategoryPathMap,
  buildCategoryTree,
  isIncomeCategory,
  isProtectedCategory,
} from '../src/db/category-tree.ts';
import { haversineMeters } from '../src/utils/geo.ts';
import { clusterSpendingPlaces, pickTypicalId } from '../src/db/predictions-math.ts';
import { ChartPalette, InteractionTokens, Palette, Radii } from '../src/constants/design-tokens.ts';
import { getTransactionAppearance } from '../src/utils/transaction-display.ts';
import { rankPayeeSuggestions } from '../src/db/payee-suggestions-math.ts';

describe('recurring-schedule', () => {
  it('preserves anchor end-of-month and leap-day semantics', () => {
    assert.equal(advanceRecurringDate('2026-01-31', '2026-01-31', 'monthly', 1), '2026-02-28');
    assert.equal(advanceRecurringDate('2026-02-28', '2026-01-31', 'monthly', 1), '2026-03-31');
    assert.equal(advanceRecurringDate('2024-02-29', '2024-02-29', 'yearly', 1), '2025-02-28');
    assert.equal(advanceRecurringDate('2027-02-28', '2024-02-29', 'yearly', 1), '2028-02-29');
  });

  it('jumps past large daily overrides without double-charging', () => {
    // Regression: >400 day override on a daily schedule previously stopped at 400 iterations
    const next = computeNextDueDate(
      '2026-01-01',
      '2026-01-01',
      'daily',
      1,
      '2027-06-15',
      '2027-06-15'
    );
    assert.equal(next, '2027-06-16');
  });

  it('gates due status by date, scheduled_time, and end_date', () => {
    assert.equal(
      isRecurringOccurrenceDueNow('2026-12-10', '09:00:00', null, '2026-12-10', '08:59:59'),
      false
    );
    assert.equal(
      isRecurringOccurrenceDueNow('2026-12-10', '09:00:00', null, '2026-12-10', '09:00:00'),
      true
    );
    assert.equal(
      isRecurringOccurrenceDueNow('2026-12-10', null, null, '2026-12-10', '00:00:01'),
      true
    );
    assert.equal(
      isRecurringOccurrenceDueNow('2026-12-11', null, '2026-12-10', '2026-12-15', '12:00:00'),
      false
    );
    assert.equal(
      formatRecurrenceSummary({ frequency: 'monthly', interval_count: 1, scheduled_time: '09:30:00' }),
      'Every month • at 09:30'
    );
  });
});

describe('datetime, format, currencies, fx-math', () => {
  it('validates real calendar dates and timezone offsets', () => {
    assert.equal(isValidYmd('2024-02-29'), true);
    assert.equal(isValidYmd('2026-02-29'), false);
    assert.equal(isValidYmd('2026-02-31'), false);
    assert.equal(addCalendarDays('2026-12-31', 1), '2027-01-01');
    assert.equal(normalizeTimeString('9:05'), '09:05:00');
    assert.equal(isValidTimezoneOffset('+04:00'), true);
    assert.equal(isValidTimezoneOffset('+25:00'), false);
    assert.equal(
      computeTimestampUnix('2026-01-01', '04:00:00', '+04:00'),
      Date.UTC(2026, 0, 1, 0, 0, 0) / 1000
    );
  });

  it('formats money cleanly without negative zero', () => {
    assert.equal(formatMoney(1234567.89), '1 234 567.89');
    assert.equal(formatMoney(-12500), '-12 500.00');
    assert.equal(formatMoney(-0.001), '0.00');
    assert.equal(round2(1.005 * 10), 10.05);
    assert.equal(isPrefilledZero('0.00'), true);
    assert.equal(isPrefilledZero('0,00'), true);
    assert.equal(isPrefilledZero('10.00'), false);
  });

  it('parses BCP-47 locales with extensions and ranks suggested currencies', () => {
    assert.equal(currencyFromLocale('en-GB-u-hc-h23'), 'GBP');
    assert.equal(currencyFromLocale('ka_GE'), 'GEL');
    assert.equal(currencyFromCountry('ge'), 'GEL');

    const suggested = deduceSuggestedCurrencies({
      existingCurrencies: ['EUR', 'GEL', 'GEL'],
      isoCountryCode: 'US',
      locale: 'en-GB',
    });
    assert.deepEqual(
      suggested.map((s) => s.currency.code),
      ['GEL', 'EUR', 'USD', 'GBP']
    );
  });

  it('converts currencies with live/fallback rates', () => {
    const rates = buildFallbackRates('GEL');
    assert.equal(rates.GEL, 1);
    const gel = convertToBaseCurrency(10, 'USD', 'GEL', rates);
    assert.ok(Math.abs(gel - 27.2) < 0.01);
  });
});

describe('category-tree & predictions-math', () => {
  it('handles income ancestry, cycle guards, path maps, and tree building', () => {
    const cats = [
      {
        id: '1',
        name: 'Income',
        parent_id: null,
        icon: null,
        color: null,
        kind: 'income',
        is_system: true,
        archived: false,
        created_at: '',
        updated_at: '',
      },
      {
        id: '2',
        name: 'Bonus',
        parent_id: '1',
        icon: null,
        color: null,
        kind: null,
        is_system: false,
        archived: false,
        created_at: '',
        updated_at: '',
      },
      {
        id: '3',
        name: 'Other',
        parent_id: null,
        icon: null,
        color: null,
        kind: 'expense',
        is_system: true,
        archived: false,
        created_at: '',
        updated_at: '',
      },
    ];
    const byId = new Map(cats.map((c) => [c.id, c]));
    assert.equal(isIncomeCategory(cats[1], byId), true);
    assert.equal(isProtectedCategory(cats[2]), true);
    assert.equal(buildCategoryPathMap(cats).get('2'), 'Income > Bonus');
    assert.equal(buildCategoryTree(cats).length, 2);
  });

  it('selects typical mode tie-broken by timestamp and clusters nearby places', () => {
    assert.equal(
      pickTypicalId([
        { id: 'a', timestamp: 10 },
        { id: 'b', timestamp: 20 },
        { id: 'a', timestamp: 15 },
        { id: 'b', timestamp: 30 },
      ]),
      'b'
    );
    assert.ok(haversineMeters(41.7, 44.8, 41.7, 44.8) === 0);
    const pins = clusterSpendingPlaces([
      {
        id: '1',
        amount: 10,
        currency: 'GEL',
        payee: 'Cafe',
        location_name: 'Rustaveli',
        latitude: 41.7,
        longitude: 44.8,
        date: '2026-12-10',
        category_name: 'Coffee',
        category_icon: null,
      },
      {
        id: '2',
        amount: 5,
        currency: 'GEL',
        payee: 'Cafe',
        location_name: 'Rustaveli',
        latitude: 41.70005,
        longitude: 44.80005,
        date: '2026-12-11',
        category_name: 'Coffee',
        category_icon: null,
      },
    ]);
    assert.equal(pins.length, 1);
    assert.equal(pins[0].totalByCurrency.GEL, 15);
  });

  it('maps centralized design tokens to transaction appearance semantics', () => {
    assert.equal(getTransactionAppearance('expense').amountColor, Palette.expense);
    assert.equal(getTransactionAppearance('income').amountColor, Palette.income);
    assert.equal(getTransactionAppearance('transfer').amountColor, Palette.transfer);
    assert.equal(
      getTransactionAppearance('transfer', { isTransferIn: true }).amountColor,
      Palette.income
    );
    assert.equal(ChartPalette.length, 8);
    assert.equal(Radii.sheet, 24);
    assert.equal(InteractionTokens.swipeSaveThresholdDx, -80);
  });

  it('ranks payee autocomplete suggestions by type, prefix/substring tier, and dominant category', () => {
    const history = [
      {
        payee: 'Starbucks',
        type: 'expense',
        category_id: 'cat-coffee',
        category_name: 'Coffee',
        category_icon: '☕',
        timestamp_unix: 100,
      },
      {
        payee: 'Starbucks',
        type: 'expense',
        category_id: 'cat-coffee',
        category_name: 'Coffee',
        category_icon: '☕',
        timestamp_unix: 200,
      },
      {
        payee: 'Mega Star Market',
        type: 'expense',
        category_id: 'cat-groc',
        category_name: 'Groceries',
        category_icon: '🛒',
        timestamp_unix: 300,
      },
      {
        payee: 'Star Consulting LLC',
        type: 'income',
        category_id: 'cat-salary',
        category_name: 'Salary',
        category_icon: '💼',
        timestamp_unix: 400,
      },
    ];

    const prefixHits = rankPayeeSuggestions(history, 'star', 'expense');
    assert.deepEqual(
      prefixHits.map((s) => s.payee),
      ['Starbucks', 'Mega Star Market']
    );
    assert.equal(prefixHits[0].categoryId, 'cat-coffee');
    // Exact typed match is hidden once completed
    assert.equal(rankPayeeSuggestions(history, 'starbucks', 'expense').length, 0);
    // Transfers never return payee chips
    assert.equal(rankPayeeSuggestions(history, 'star', 'transfer').length, 0);
  });
});
