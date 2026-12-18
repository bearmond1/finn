import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  detectBankSender,
  normalizeSmsMerchant,
  parseBankSms,
} from '../src/services/sms-parser.ts';

describe('sms-parser', () => {
  it('detects supported bank senders case-insensitively', () => {
    assert.deepEqual(detectBankSender('  tbc sms '), {
      supported: true,
      bank: 'tbc',
      label: 'TBC Bank',
    });
    assert.deepEqual(detectBankSender('Credo Bank'), {
      supported: true,
      bank: 'credo',
      label: 'Credo Bank',
    });
    assert.deepEqual(detectBankSender('RandomShop'), {
      supported: false,
      bank: null,
      label: null,
    });
  });

  it('normalizes transit codes, PSP prefixes, legal suffixes, and cities', () => {
    assert.deepEqual(normalizeSmsMerchant('TBCTPBUS>TBILISI GE'), {
      merchant: 'Tbilisi Bus',
      city: 'TBILISI',
      country: 'GE',
    });
    assert.deepEqual(normalizeSmsMerchant('GOOGLE *YOUTUBEPREMIUM>DUBLIN IE'), {
      merchant: 'YouTube Premium',
      city: 'DUBLIN',
      country: 'IE',
    });
    assert.deepEqual(normalizeSmsMerchant('LTD SPAR GEORGIA>TBILISI GE'), {
      merchant: 'SPAR Georgia',
      city: 'TBILISI',
      country: 'GE',
    });
  });

  it('parses TBC T1 reversal, T2 card/ATM, T3 transit, T4-T6 transfers', () => {
    const t1 = parseBankSms(
      'TBC SMS',
      'Reversal:\n12.50 GEL\n(*1234)\nWOLT>TBILISI GE\nBalance: 1,250.00 GEL'
    );
    assert.equal(t1?.ruleId, 'TBC_REVERSAL');
    assert.equal(t1?.kind, 'reversal');
    assert.equal(t1?.direction, 'inflow');
    assert.equal(t1?.amount, 12.5);
    assert.equal(t1?.remainingBalance, 1250);

    const t2 = parseBankSms(
      'TBC SMS',
      '45.20 GEL\n(*4321)\nATM TBC RUSTAVELI>TBILISI GE\nBalance: 300.00 GEL'
    );
    assert.equal(t2?.ruleId, 'TBC_CARD_WITH_BALANCE');
    assert.equal(t2?.kind, 'atm_withdrawal');
    assert.equal(t2?.amount, 45.2);

    const t3 = parseBankSms('TBC SMS', '1.00 GEL\n(*4321)\nTBCTPBUS 15/12/2026 09:15:02');
    assert.equal(t3?.ruleId, 'TBC_CARD_NO_BALANCE');
    assert.equal(t3?.merchant, 'Tbilisi Bus');
    assert.equal(t3?.remainingBalance, null);

    const t6 = parseBankSms(
      'TBC SMS',
      'Automatic transfer was performed on 05/12/2026. Transferred amount 250.00 GEL'
    );
    assert.equal(t6?.ruleId, 'TBC_AUTO_TRANSFER_OUT');
    assert.equal(t6?.explicitDateYmd, '2026-12-05');
    assert.equal(t6?.amount, 250);
  });

  it('parses Credo C1-C6 messages', () => {
    const c1 = parseBankSms(
      'CREDO BANK',
      'Payment: 19.99 USD\nCard N ****5678\nAPPLE.COM/BILL\nBalance: 420.10 GEL'
    );
    assert.equal(c1?.ruleId, 'CREDO_CARD_PAYMENT');
    assert.equal(c1?.amount, 19.99);
    assert.equal(c1?.currency, 'USD');
    assert.equal(c1?.remainingBalance, 420.1);
    assert.equal(c1?.balanceCurrency, 'GEL');

    const c2 = parseBankSms(
      'CREDO',
      'Service/utility payment\nAmount: 40.00 GEL;\nService: MagtiCom, ID: 599123456\nBalance: 380.10 GEL'
    );
    assert.equal(c2?.ruleId, 'CREDO_UTILITY_PAYMENT');
    assert.equal(c2?.serviceAccountId, '599123456');

    const c6 = parseBankSms(
      'CREDO',
      'Accrued interest on your 98765 deposit, 01/12/2026, amount 15.40 GEL; Available Balance: 5,015.40 GEL'
    );
    assert.equal(c6?.ruleId, 'CREDO_DEPOSIT_INTEREST');
    assert.equal(c6?.kind, 'interest_income');
    assert.equal(c6?.explicitDateYmd, '2026-12-01');
  });

  it('rejects OTPs, declined transactions, loyalty notices, and comma-only amounts', () => {
    assert.equal(parseBankSms('TBC SMS', 'Code: 123456 for online payment'), null);
    assert.equal(parseBankSms('TBC SMS', '10.00 GEL\n(*1234)\nSPAR\nPayment was declined'), null);
    assert.equal(parseBankSms('TBC SMS', "You've earned 1.50 GEL cashback"), null);
    assert.equal(parseBankSms('CREDO', '# SMS Code: 998877'), null);
    // Regression: lone comma must never match and yield NaN
    assert.equal(parseBankSms('TBC SMS', ', GEL\n(*1234)\nSPAR\nBalance: 100.00 GEL'), null);
    assert.equal(parseBankSms('TBC SMS', '10.00 GEL\n(*1234)\nSPAR\nBalance: , GEL'), null);
  });

  it('supports bound fallback mode for custom sender aliases', () => {
    const body = '10.00 GEL\n(*1234)\nSPAR>TBILISI GE\nBalance: 90.00 GEL';
    assert.equal(parseBankSms('MYBANK', body, false), null);
    const parsed = parseBankSms('MYBANK', body, true);
    assert.equal(parsed?.bank, 'tbc');
    assert.equal(parsed?.amount, 10);
  });
});
