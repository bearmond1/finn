import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildNormalizedImportPlan,
  serializeJoinedCsv,
} from '../src/db/data-transfer-format.ts';
import {
  buildFallbackRates,
  computeConvertedAmount,
  computeExchangeRate,
  formatExchangeRate,
  getExchangeRateBetween,
  isCrossCurrency,
} from '../src/services/fx-math.ts';

describe('fx-math cross-currency transaction calculations', () => {
  it('detects cross-currency pairs case-insensitively', () => {
    assert.equal(isCrossCurrency('usd', 'GEL'), true);
    assert.equal(isCrossCurrency('gel', 'GEL'), false);
    assert.equal(isCrossCurrency(null, 'GEL'), false);
  });

  it('computes default exchange rate and converted amount from rates map', () => {
    // rates map: 1 GEL -> 0.367647 USD (so 1 USD = ~2.72 GEL)
    const gelRates = buildFallbackRates('GEL');
    const rate = getExchangeRateBetween('USD', 'GEL', gelRates);
    assert.equal(rate, 2.72);
    assert.equal(computeConvertedAmount(50, rate), 136);
    assert.equal(getExchangeRateBetween('GEL', 'GEL', gelRates), 1);
  });

  it('recalculates converted amount when user overrides conversion rate, and rate when user overrides converted amount', () => {
    const typedAmount = 50; // USD

    // 1. User specifies manual conversion rate 2.78 -> recalc converted amount in GEL
    const customRate = 2.78;
    const recalcConverted = computeConvertedAmount(typedAmount, customRate);
    assert.equal(recalcConverted, 139);

    // 2. User specifies actual charged converted amount 141.50 GEL -> recalc conversion rate
    const customConverted = 141.5;
    const recalcRate = computeExchangeRate(typedAmount, customConverted);
    assert.equal(recalcRate, 2.83);
    assert.equal(computeConvertedAmount(typedAmount, recalcRate), 141.5);
    assert.equal(formatExchangeRate(recalcRate), '2.83');

    // Non-terminating decimal rate preserves precision for round-trip
    const oddConverted = 137.33;
    const oddRate = computeExchangeRate(49, oddConverted);
    assert.equal(computeConvertedAmount(49, oddRate), oddConverted);
  });

  it('round-trips cross-currency transactions through joined CSV export and import', () => {
    const rows = [
      {
        id: 'txn-fx-1',
        date: '2026-12-25',
        time: '10:00:00',
        timezone: '+04:00',
        timestamp_unix: 1798178400,
        type: 'expense',
        amount: 50,
        currency: 'USD',
        exchange_rate: 2.75,
        converted_amount: 137.5,
        account_id: 'acc-gel',
        account_name: 'TBC GEL',
        account_type: 'checking',
        account_currency: 'GEL',
        account_initial_balance: 500,
        account_icon: '💳',
        account_color: '#2196F3',
        account_note: null,
        to_account_id: null,
        to_account_name: null,
        to_account_type: null,
        to_account_currency: null,
        to_account_initial_balance: null,
        category_id: 'cat-shop',
        category_name: 'Shopping',
        category_kind: 'expense',
        category_icon: '🛍️',
        category_color: '#00BCD4',
        parent_category_id: null,
        parent_category_name: null,
        parent_category_icon: null,
        parent_category_color: null,
        category_path: 'Shopping',
        payee: 'Amazon',
        note: 'USB cable',
        tags: [],
        location_name: null,
        latitude: null,
        longitude: null,
        recurring_id: null,
        recurring_frequency: null,
        recurring_interval: null,
        recurring_anchor_date: null,
        created_at: '2026-12-25T06:00:00.000Z',
        updated_at: '2026-12-25T06:00:00.000Z',
      },
    ];

    const csv = serializeJoinedCsv(rows);
    const plan = buildNormalizedImportPlan({
      rawText: csv,
      mode: 'overwrite',
      existingAccounts: [],
      existingCategories: [],
      idGenerator: () => 'gen-id',
    });

    assert.equal(plan.accounts.length, 1);
    assert.equal(plan.accounts[0].currency, 'GEL');
    assert.equal(plan.transactions.length, 1);
    assert.equal(plan.transactions[0].amount, 50);
    assert.equal(plan.transactions[0].currency, 'USD');
    assert.equal(plan.transactions[0].exchange_rate, 2.75);
    assert.equal(plan.transactions[0].converted_amount, 137.5);
  });
});
