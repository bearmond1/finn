import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  buildNormalizedImportPlan,
  EXPORT_SCHEMA_VERSION,
  isSecretMetaKey,
  parseCsvTable,
  serializeExportJson,
} from '../src/db/data-transfer-format.ts';

describe('data-transfer-format (full JSON export & JSON/CSV import)', () => {
  it('round-trips full v2 JSON backup including soft deletes, attachments, recurring, telemetry, SMS, and non-secret settings', () => {
    const bundle = {
      schema_version: EXPORT_SCHEMA_VERSION,
      exported_at: '2026-12-30T10:00:00.000Z',
      accounts: [
        {
          id: 'acc-1',
          name: 'TBC Card',
          type: 'checking',
          currency: 'GEL',
          initial_balance: 1000,
          color: '#2196F3',
          icon: '💳',
          note: 'Primary',
          archived: false,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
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
          id: 'cat-food',
          name: 'Food & Dining',
          parent_id: null,
          parent_name: null,
          category_path: 'Food & Dining',
          icon: '🍔',
          color: '#FF9800',
          kind: 'expense',
          is_system: true,
          archived: false,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'cat-groc',
          name: 'Groceries',
          parent_id: 'cat-food',
          parent_name: 'Food & Dining',
          category_path: 'Food & Dining > Groceries',
          icon: '🛒',
          color: '#FFA726',
          kind: 'expense',
          is_system: true,
          archived: false,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      transactions: [
        {
          id: 'txn-1',
          date: '2026-12-19',
          time: '14:30:00',
          timezone: '+04:00',
          timestamp_unix: 1797676200,
          type: 'expense',
          amount: 24.5,
          currency: 'GEL',
          exchange_rate: 1,
          converted_amount: 24.5,
          account_id: 'acc-1',
          account_name: 'TBC Card',
          account_type: 'checking',
          account_currency: 'GEL',
          account_initial_balance: 1000,
          account_icon: '💳',
          account_color: '#2196F3',
          account_note: 'Primary',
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
          payee: 'Goodwill',
          note: 'Milk & bread',
          tags: ['sms', 'weekly'],
          attachments: ['file:///receipt-1.jpg'],
          location_name: 'Vake, Tbilisi',
          latitude: 41.7151,
          longitude: 44.8271,
          recurring_id: 'rec-1',
          recurring_frequency: 'monthly',
          recurring_interval: 1,
          recurring_anchor_date: '2026-12-19',
          created_at: '2026-12-19T10:30:00.000Z',
          updated_at: '2026-12-19T10:30:00.000Z',
          is_deleted: false,
        },
        {
          id: 'txn-deleted',
          date: '2026-12-18',
          time: '09:00:00',
          timezone: '+04:00',
          timestamp_unix: 1797570000,
          type: 'expense',
          amount: 10,
          currency: 'GEL',
          exchange_rate: 1,
          converted_amount: 10,
          account_id: 'acc-1',
          account_name: 'TBC Card',
          account_type: 'checking',
          account_currency: 'GEL',
          account_initial_balance: 1000,
          account_icon: '💳',
          account_color: '#2196F3',
          account_note: 'Primary',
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
          payee: 'Duplicate',
          note: null,
          tags: [],
          attachments: null,
          location_name: null,
          latitude: null,
          longitude: null,
          recurring_id: null,
          recurring_frequency: null,
          recurring_interval: null,
          recurring_anchor_date: null,
          created_at: '2026-12-18T05:00:00.000Z',
          updated_at: '2026-12-18T05:10:00.000Z',
          is_deleted: true,
        },
      ],
      recurring_transactions: [
        {
          id: 'rec-1',
          series_id: 'series-1',
          type: 'expense',
          amount: 24.5,
          currency: 'GEL',
          account_id: 'acc-1',
          to_account_id: null,
          category_id: 'cat-groc',
          payee: 'Goodwill',
          note: 'Monthly basket',
          frequency: 'monthly',
          interval_count: 1,
          anchor_date: '2026-12-19',
          scheduled_time: '14:30:00',
          timezone: '+04:00',
          end_date: null,
          next_due_date: '2027-01-19',
          next_override_date: null,
          auto_submit: true,
          active: true,
          created_at: '2026-12-01T00:00:00.000Z',
          updated_at: '2026-12-19T10:30:00.000Z',
        },
      ],
      prediction_corrections: [
        {
          id: 'pred-1',
          source: 'sms_suggestion',
          field: 'category',
          predicted_value: 'cat-food',
          corrected_value: 'cat-groc',
          context_json: '{"merchant":"goodwill"}',
          transaction_id: 'txn-1',
          sms_suggestion_id: 'sms-1',
          created_at: '2026-12-19T10:30:00.000Z',
        },
      ],
      account_sms_bindings: [
        {
          account_id: 'acc-1',
          thread_id: 'thread-99',
          sender_address: 'TBC SMS',
          min_date_ms: 1797000000000,
          last_sms_balance: 975.5,
          last_sms_balance_currency: 'GEL',
          last_sms_balance_date_ms: 1797676200000,
          dismissed_balance_date_ms: null,
          created_at: '2026-12-01T00:00:00.000Z',
          updated_at: '2026-12-19T10:30:00.000Z',
        },
      ],
      sms_suggestions: [
        {
          id: 'sms-1',
          sms_id: 'android-sms-42',
          account_id: 'acc-1',
          sender_address: 'TBC SMS',
          sms_date_ms: 1797676200000,
          date: '2026-12-19',
          time: '14:30:00',
          type: 'expense',
          amount: 24.5,
          currency: 'GEL',
          original_amount: null,
          original_currency: null,
          merchant: 'Goodwill',
          merchant_raw: 'GOODWILL VAKE',
          category_id: 'cat-groc',
          predicted_category_id: 'cat-food',
          remaining_balance: 975.5,
          balance_currency: 'GEL',
          note: null,
          raw_body: 'Purchase 24.50 GEL at GOODWILL VAKE. Bal: 975.50 GEL',
          rule_id: 'T2',
          status: 'accepted',
          transaction_id: 'txn-1',
          duplicate_of_txn_id: null,
          location_name: 'Vake, Tbilisi',
          latitude: 41.7151,
          longitude: 44.8271,
          created_at: '2026-12-19T10:30:00.000Z',
          updated_at: '2026-12-19T10:30:00.000Z',
        },
      ],
      settings: {
        base_currency: 'GEL',
        location_guess_enabled: 'true',
        auth_token: 'must-be-filtered-out',
      },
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
    assert.equal(plan.accounts.length, 2);
    assert.equal(plan.categories.length, 2);
    assert.equal(plan.categories[0].id, 'cat-food');
    assert.equal(plan.categories[1].parent_id, 'cat-food');
    assert.equal(plan.transactions.length, 2);
    assert.deepEqual(plan.transactions[0].attachments, ['file:///receipt-1.jpg']);
    assert.equal(plan.transactions[0].is_deleted, false);
    assert.equal(plan.transactions[1].id, 'txn-deleted');
    assert.equal(plan.transactions[1].is_deleted, true);

    assert.equal(plan.hasRecurringTransactions, true);
    assert.equal(plan.recurring_transactions.length, 1);
    assert.equal(plan.recurring_transactions[0].auto_submit, true);

    assert.equal(plan.hasPredictionCorrections, true);
    assert.equal(plan.prediction_corrections.length, 1);
    assert.equal(plan.prediction_corrections[0].corrected_value, 'cat-groc');

    assert.equal(plan.hasAccountSmsBindings, true);
    assert.equal(plan.account_sms_bindings.length, 1);
    assert.equal(plan.account_sms_bindings[0].sender_address, 'TBC SMS');

    assert.equal(plan.hasSmsSuggestions, true);
    assert.equal(plan.sms_suggestions.length, 1);
    assert.equal(plan.sms_suggestions[0].status, 'accepted');

    assert.equal(plan.hasSettings, true);
    assert.equal(plan.settings.base_currency, 'GEL');
    assert.equal(plan.settings.auth_token, undefined);
    assert.equal(isSecretMetaKey('auth_token'), true);
    assert.equal(isSecretMetaKey('base_currency'), false);
  });

  it('imports external RFC 4180 CSV without UUIDs and enforces single-currency per account', () => {
    const externalCsv = [
      'date,type,amount,currency,account_name,parent_category_name,category_name,payee,note',
      '2026-11-01,expense,12.50,GEL,Wallet,Food & Dining,Coffee,"Shavi ""Vake""","Milk, bread\nand coffee"',
      '2026-11-02,expense,10.00,USD,Wallet,Shopping,Online,Amazon,Cable',
      '2026-11-03,income,3000,GEL,Bank,Income,Salary,Employer,Monthly',
    ].join('\n');

    const parsed = parseCsvTable('\uFEFF' + externalCsv);
    assert.equal(parsed.length, 3);
    assert.equal(parsed[0].payee, 'Shavi "Vake"');
    assert.equal(parsed[0].note, 'Milk, bread\nand coffee');

    let seq = 0;
    const plan = buildNormalizedImportPlan({
      rawText: externalCsv,
      mode: 'overwrite',
      existingAccounts: [],
      existingCategories: [],
      idGenerator: () => `gen-${++seq}`,
    });

    assert.equal(plan.format, 'csv');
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
});
