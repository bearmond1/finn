import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildNormalizedImportPlan,
  JOINED_CSV_COLUMNS,
  parseCsvTable,
  serializeExportJson,
  serializeJoinedCsv,
} from '../src/db/data-transfer-format.ts';

describe('data-transfer-format (CSV/JSON export & import)', () => {
  it('serializes and round-trips RFC 4180 CSV with joined account, parent category, tags, and quotes', () => {
    const rows = [
      {
        id: 'txn-1',
        date: '2026-12-19',
        time: '14:30:00',
        timezone: '+04:00',
        timestamp_unix: 1797676200,
        type: 'expense',
        amount: 24.5,
        currency: 'GEL',
        account_id: 'acc-1',
        account_name: 'TBC Card',
        account_type: 'checking',
        account_currency: 'GEL',
        account_initial_balance: 1000,
        account_icon: '💳',
        account_color: '#2196F3',
        account_note: 'Primary, daily',
        to_account_id: null,
        to_account_name: null,
        to_account_type: null,
        to_account_currency: null,
        to_account_initial_balance: null,
        category_id: 'cat-groc',
        category_name: 'Groceries',
        category_kind: 'expense',
        category_icon: '🛒',
        category_color: '#FFA726',
        parent_category_id: 'cat-food',
        parent_category_name: 'Food & Dining',
        parent_category_icon: '🍔',
        parent_category_color: '#FF9800',
        category_path: 'Food & Dining > Groceries',
        payee: 'Goodwill "Vake"',
        note: 'Milk, bread\nand coffee',
        tags: ['sms', 'weekly'],
        location_name: 'Vake, Tbilisi',
        latitude: 41.7151,
        longitude: 44.8271,
        recurring_id: null,
        recurring_frequency: null,
        recurring_interval: null,
        recurring_anchor_date: null,
        created_at: '2026-12-19T10:30:00.000Z',
        updated_at: '2026-12-19T10:30:00.000Z',
      },
    ];

    const csv = serializeJoinedCsv(rows);
    const headerLine = csv.split('\n')[0];
    assert.equal(headerLine, JOINED_CSV_COLUMNS.join(','));

    const parsed = parseCsvTable('\uFEFF' + csv);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].payee, 'Goodwill "Vake"');
    assert.equal(parsed[0].note, 'Milk, bread\nand coffee');
    assert.equal(parsed[0].parent_category_name, 'Food & Dining');
    assert.equal(parsed[0].category_path, 'Food & Dining > Groceries');

    let seq = 0;
    const plan = buildNormalizedImportPlan({
      rawText: csv,
      mode: 'overwrite',
      existingAccounts: [],
      existingCategories: [],
      idGenerator: () => `gen-${++seq}`,
    });

    assert.equal(plan.format, 'csv');
    assert.equal(plan.accounts.length, 1);
    assert.equal(plan.accounts[0].initial_balance, 1000);
    assert.equal(plan.categories.length, 2);
    // Parent must precede child for FK-safe insertion
    assert.equal(plan.categories[0].name, 'Food & Dining');
    assert.equal(plan.categories[1].name, 'Groceries');
    assert.equal(plan.categories[1].parent_id, plan.categories[0].id);
    assert.equal(plan.transactions.length, 1);
    assert.deepEqual(plan.transactions[0].tags, ['sms', 'weekly']);
    assert.equal(plan.transactions[0].latitude, 41.7151);
  });

  it('imports external merged CSV without UUIDs and enforces single-currency per account', () => {
    const externalCsv = [
      'date,type,amount,currency,account_name,parent_category_name,category_name,payee',
      '2026-11-01,expense,12.50,GEL,Wallet,Food & Dining,Coffee,Shavi',
      '2026-11-02,expense,10.00,USD,Wallet,Shopping,Online,Amazon',
      '2026-11-03,income,3000,GEL,Bank,Income,Salary,Employer',
    ].join('\n');

    let seq = 0;
    const plan = buildNormalizedImportPlan({
      rawText: externalCsv,
      mode: 'overwrite',
      existingAccounts: [],
      existingCategories: [],
      idGenerator: () => `gen-${++seq}`,
    });

    assert.equal(plan.transactions.length, 3);
    assert.equal(plan.accounts.length, 3);
    const walletGel = plan.accounts.find((a) => a.name === 'Wallet');
    const walletUsd = plan.accounts.find((a) => a.name === 'Wallet (USD)');
    assert.ok(walletGel && walletGel.currency === 'GEL');
    assert.ok(walletUsd && walletUsd.currency === 'USD');
    assert.ok(plan.warnings.some((w) => w.includes('Split multi-currency account')));

    const salaryCat = plan.categories.find((c) => c.name === 'Salary');
    assert.equal(salaryCat?.kind, 'income');
    assert.ok(salaryCat?.parent_id);
  });

  it('round-trips full JSON export bundle preserving empty accounts and custom hierarchy', () => {
    const bundle = {
      schema_version: 'finn-mobile-export-v1',
      exported_at: '2026-12-20T00:00:00.000Z',
      accounts: [
        {
          id: 'acc-sav',
          name: 'Savings Vault',
          type: 'savings',
          currency: 'EUR',
          initial_balance: 5000,
          color: '#4CAF50',
          icon: '🏦',
          note: 'Reserve',
          archived: false,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      categories: [
        {
          id: 'cat-root',
          name: 'Housing',
          parent_id: null,
          parent_name: null,
          category_path: 'Housing',
          icon: '🏠',
          color: '#2196F3',
          kind: 'expense',
          is_system: true,
          archived: false,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      transactions: [],
    };

    const json = serializeExportJson(bundle);
    const plan = buildNormalizedImportPlan({
      rawText: json,
      mode: 'overwrite',
      existingAccounts: [],
      existingCategories: [],
      idGenerator: () => 'unused',
    });

    assert.equal(plan.format, 'json');
    assert.equal(plan.accounts.length, 1);
    assert.equal(plan.accounts[0].id, 'acc-sav');
    assert.equal(plan.accounts[0].initial_balance, 5000);
    assert.equal(plan.categories.length, 1);
    assert.equal(plan.transactions.length, 0);
  });
});
