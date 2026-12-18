import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  analyzeSmsMessages,
  findBalanceSyncCutoff,
  findHighConfidenceMatch,
  findMediumConfidenceMatch,
  matchCapturedLocation,
  shouldTrackBalanceOnAccount,
} from '../src/services/sms-matching.ts';
import {
  computeEffectiveBalanceDiff,
  isDiffExplainedByPending,
  subsetMatchesTargetCents,
} from '../src/db/sms-reconciliation-math.ts';

describe('sms-matching', () => {
  it('pairs 24h reversals and resolves exact cross-currency FX balance deltas', () => {
    const account = { type: 'checking', currency: 'GEL' };
    const t0 = 1_700_000_000_000;
    const messages = [
      {
        id: '1',
        address: 'TBC SMS',
        body: '10.00 GEL\n(*1234)\nSPAR\nBalance: 100.00 GEL',
        dateMs: t0,
        dateSentMs: t0,
      },
      {
        id: '2',
        address: 'TBC SMS',
        body: '10.00 USD\n(*1234)\nIHERB\nBalance: 72.50 GEL',
        dateMs: t0 + 60_000,
        dateSentMs: t0 + 60_000,
      },
      {
        id: '3',
        address: 'TBC SMS',
        body: '5.00 GEL\n(*1234)\nWOLT\nBalance: 67.50 GEL',
        dateMs: t0 + 120_000,
        dateSentMs: t0 + 120_000,
      },
      {
        id: '4',
        address: 'TBC SMS',
        body: 'Reversal:\n5.00 GEL\n(*1234)\nWOLT\nBalance: 72.50 GEL',
        dateMs: t0 + 180_000,
        dateSentMs: t0 + 180_000,
      },
    ];

    const res = analyzeSmsMessages(messages, 'TBC SMS', account, { USD: 0.36 });
    assert.equal(res.reversedSmsIds.has('3'), true);
    assert.equal(res.reversedSmsIds.has('4'), true);
    assert.equal(res.latestAccountBalance?.balance, 72.5);

    const usdItem = res.analyzed.find((a) => a.msg.id === '2');
    assert.equal(usdItem?.resolvedAmount, 27.5);
    assert.equal(usdItem?.originalAmount, 10);
    assert.equal(usdItem?.originalCurrency, 'USD');
    assert.equal(usdItem?.note, 'Original: 10.00 USD');
  });

  it('ignores deposit interest balances on non-savings accounts', () => {
    const parsed = {
      kind: 'interest_income',
      remainingBalance: 5000,
      balanceCurrency: 'GEL',
    };
    assert.equal(shouldTrackBalanceOnAccount({ type: 'checking', currency: 'GEL' }, parsed), false);
    assert.equal(shouldTrackBalanceOnAccount({ type: 'savings', currency: 'GEL' }, parsed), true);
  });

  it('matches high and medium confidence transactions 1-to-1 and respects balance sync cutoff', () => {
    const candidates = [
      {
        id: 'txn-1',
        type: 'expense',
        effectiveDirection: 'outflow',
        amount: 25.0,
        date: '2026-12-10',
        time: '12:00:00',
        timestamp_unix: 1_765_368_000,
        payee: null,
      },
    ];
    const claimed = new Set();
    const hit = findHighConfidenceMatch(
      candidates,
      claimed,
      'outflow',
      25.0,
      '2026-12-10',
      1_765_368_600
    );
    assert.equal(hit?.id, 'txn-1');

    claimed.add('txn-1');
    const secondHit = findHighConfidenceMatch(
      candidates,
      claimed,
      'outflow',
      25.0,
      '2026-12-10',
      1_765_368_600
    );
    assert.equal(secondHit, null);

    // Medium confidence cross-currency within 3.5%
    const med = findMediumConfidenceMatch(
      candidates,
      new Set(),
      new Set(),
      'outflow',
      25.5,
      true,
      '2026-12-10',
      1_765_368_600
    );
    assert.equal(med?.id, 'txn-1');

    const cutoff = findBalanceSyncCutoff(
      [
        {
          msg: { id: 'm1', address: 'TBC', body: '', dateMs: 1_765_368_000_000, dateSentMs: 0 },
          parsed: {
            bank: 'tbc',
            ruleId: 'TBC_CARD_WITH_BALANCE',
            direction: 'outflow',
            kind: 'card_payment',
            amount: 25,
            currency: 'GEL',
            merchant: 'Spar',
            merchantRaw: 'SPAR',
            city: null,
            country: null,
            remainingBalance: 100.0,
            balanceCurrency: 'GEL',
            accountHint: null,
          },
          resolvedAmount: 25,
          originalAmount: null,
          originalCurrency: null,
          note: null,
        },
      ],
      { type: 'checking', currency: 'GEL', balance: 100.0, initial_balance: 0 },
      1,
      1_765_368_000
    );
    assert.equal(cutoff, 1_765_368_000_000);
  });

  it('never stamps current foreground location onto historical SMS', () => {
    const now = 1_765_500_000_000;
    const fg = { latitude: 41.7, longitude: 44.8, locationName: 'Tbilisi', updatedAt: now - 5_000 };
    // Historical SMS (1 hour old) -> null
    assert.equal(
      matchCapturedLocation([], 'TBC SMS', 'body', now - 3_600_000, 0, fg, now),
      null
    );
    // Fresh SMS (10s old) -> foreground snapshot
    const fresh = matchCapturedLocation([], 'TBC SMS', 'body', now - 10_000, 0, fg, now);
    assert.equal(fresh?.latitude, 41.7);
    assert.equal(fresh?.locationName, 'Tbilisi');
  });
});

describe('sms-reconciliation-math', () => {
  it('suppresses warnings explained by subset of pending SMS and accounts partial pending deltas', () => {
    assert.equal(subsetMatchesTargetCents([-1250, -3000, -500], -4250, 5), true);
    assert.equal(subsetMatchesTargetCents([-1250, -3000], -5000, 5), false);

    const pending = [
      { signedDelta: -12.5, smsDateMs: 1000, isPossibleDup: false },
      { signedDelta: -30.0, smsDateMs: 2000, isPossibleDup: false },
    ];
    assert.equal(isDiffExplainedByPending(-42.5, pending, 2500), true);
    assert.equal(computeEffectiveBalanceDiff(100, 57.5, pending, 2500), null);

    // Partial pending: app=100, sms=40 (rawDiff=-60), pending=-42.5 -> effectiveDiff=-17.5
    const partial = computeEffectiveBalanceDiff(100, 40, pending, 2500);
    assert.deepEqual(partial, { effectiveDiff: -17.5, accountedPendingDelta: -42.5 });

    // Below 1.0 unit threshold -> suppressed
    assert.equal(computeEffectiveBalanceDiff(100, 99.4, [], 2500), null);
  });
});
