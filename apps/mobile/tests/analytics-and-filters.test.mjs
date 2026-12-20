import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildCategoryTrendComparison,
  expandCategoryWithDescendants,
  formatDeltaBadge,
  resolvePeriodWindows,
  sanitizeWidgetPeriod,
} from '../src/db/analytics-math.ts';

test('analytics-math: resolvePeriodWindows computes exact rolling, MTD, YTD, and custom windows', () => {
  const refDate = new Date(2026, 2, 31); // March 31, 2026 (non-leap Feb has 28 days)

  const w7 = resolvePeriodWindows({ preset: '7d' }, refDate);
  assert.equal(w7.currentStart, '2026-03-25');
  assert.equal(w7.currentEnd, '2026-03-31');
  assert.equal(w7.previousStart, '2026-03-18');
  assert.equal(w7.previousEnd, '2026-03-24');
  assert.equal(w7.dayCount, 7);

  // MTD on Mar 31 clamps previous month end cleanly to Feb 28
  const mtd = resolvePeriodWindows({ preset: 'this_month' }, refDate);
  assert.equal(mtd.currentStart, '2026-03-01');
  assert.equal(mtd.currentEnd, '2026-03-31');
  assert.equal(mtd.previousStart, '2026-02-01');
  assert.equal(mtd.previousEnd, '2026-02-28');
  assert.equal(mtd.shortLabel, 'MTD');

  // YTD comparison
  const ytd = resolvePeriodWindows({ preset: 'this_year' }, new Date(2026, 11, 20));
  assert.equal(ytd.currentStart, '2026-01-01');
  assert.equal(ytd.currentEnd, '2026-12-20');
  assert.equal(ytd.previousStart, '2025-01-01');
  assert.equal(ytd.previousEnd, '2025-12-20');

  // Custom days clamped to [1, 365]
  const custom = resolvePeriodWindows(sanitizeWidgetPeriod({ preset: 'custom', customDays: 45 }), refDate);
  assert.equal(custom.dayCount, 45);
  assert.equal(custom.label, 'Last 45 Days');
  const clamped = sanitizeWidgetPeriod({ preset: 'custom', customDays: 999 });
  assert.equal(clamped.customDays, 365);
});

test('analytics-math: buildCategoryTrendComparison compares periods with FX and sorts by largest delta', () => {
  const fxRates = { USD: 1, EUR: 0.5 }; // 1 EUR = 2 USD (convertToBaseCurrency divides by rate)
  const currentRows = [
    {
      category_id: 'cat-food',
      category_name: 'Food',
      category_icon: '🍔',
      category_color: '#FF9800',
      currency: 'USD',
      amount: 150,
    },
    {
      category_id: 'cat-rent',
      category_name: 'Rent',
      category_icon: '🏠',
      category_color: '#2196F3',
      currency: 'EUR',
      amount: 500, // 1000 USD
    },
    {
      category_id: 'cat-coffee',
      category_name: 'Coffee',
      category_icon: '☕',
      category_color: '#795548',
      currency: 'USD',
      amount: 40,
    },
  ];
  const previousRows = [
    {
      category_id: 'cat-food',
      category_name: 'Food',
      category_icon: '🍔',
      category_color: '#FF9800',
      currency: 'USD',
      amount: 300,
    },
    {
      category_id: 'cat-rent',
      category_name: 'Rent',
      category_icon: '🏠',
      category_color: '#2196F3',
      currency: 'USD',
      amount: 1000,
    },
  ];

  const trend = buildCategoryTrendComparison(currentRows, previousRows, 'USD', fxRates);
  assert.equal(trend.currentTotal, 1190);
  assert.equal(trend.previousTotal, 1300);
  assert.equal(trend.totalDelta, -110);
  assert.equal(trend.items.length, 3);

  // Biggest mover: Food (-150), then Coffee (+40 NEW), then Rent (0 flat)
  assert.equal(trend.items[0].name, 'Food');
  assert.equal(trend.items[0].delta, -150);
  assert.equal(trend.items[0].deltaPercent, -50);
  assert.equal(trend.items[0].direction, 'down');
  assert.equal(formatDeltaBadge(-150, -50, 'down'), '▼ -50%');

  assert.equal(trend.items[1].name, 'Coffee');
  assert.equal(trend.items[1].direction, 'new');
  assert.equal(trend.items[1].deltaPercent, null);
  assert.equal(formatDeltaBadge(40, null, 'new'), 'NEW');

  assert.equal(trend.items[2].name, 'Rent');
  assert.equal(trend.items[2].direction, 'flat');
  assert.equal(trend.items[2].delta, 0);
});

test('analytics-math: expandCategoryWithDescendants includes parent and nested subcategories safely', () => {
  const cats = [
    { id: 'root', parent_id: null },
    { id: 'c1', parent_id: 'root' },
    { id: 'c2', parent_id: 'root' },
    { id: 'c1a', parent_id: 'c1' },
    { id: 'other', parent_id: null },
  ];
  const ids = expandCategoryWithDescendants('root', cats);
  assert.deepEqual(ids.sort(), ['c1', 'c1a', 'c2', 'root']);
});
