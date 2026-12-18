import { normalizeSmsMerchant } from './merchant';
import { dmyToYmd, parseMoney, type ParsedBankSms } from './types';

export const TBC_SENDERS = new Set(['TBC SMS', 'TBC', 'TBC BANK', 'TBCBANK']);

/**
 * Hermes-safe TBC Bank SMS parser (positional capture groups only).
 */
export function tryParseTbcBody(text: string): ParsedBankSms | null {
  if (
    /^Code:\s*\d+/i.test(text) ||
    /\b(?:was\s+declined|declined|insufficient\s+funds)\b/i.test(text) ||
    /^you['’]ve\s+earned\s+\d[\d.,]*\s*[A-Z]{3}\b/i.test(text) ||
    /\b(?:TBC SMS Code:|verification code is|ready for Google Pay|password has been changed|accessed your Digital Bank|deposit has been renewed)\b/i.test(
      text
    )
  ) {
    return null;
  }

  // T1: Reversal
  let m =
    /^Reversal:\s*\n(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n\(\*(\d{4})\)\s*\n([^\n]+?)\s*\nBalance:\s*(-?\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const amount = parseMoney(m[1]);
    const remainingBalance = parseMoney(m[5]);
    if (!Number.isFinite(amount) || !Number.isFinite(remainingBalance)) return null;
    const rawMerch = m[4].trim();
    const norm = normalizeSmsMerchant(rawMerch);
    return {
      bank: 'tbc',
      ruleId: 'TBC_REVERSAL',
      direction: 'inflow',
      kind: 'reversal',
      amount,
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawMerch,
      city: norm.city,
      country: norm.country,
      remainingBalance,
      balanceCurrency: m[6].toUpperCase(),
      accountHint: `card:${m[3]}`,
    };
  }

  // T2: Card payment / ATM withdrawal with Balance
  m =
    /^(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n\(\*(\d{4})\)\s*\n([^\n]+?)\s*\nBalance:\s*(-?\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const amount = parseMoney(m[1]);
    const remainingBalance = parseMoney(m[5]);
    if (!Number.isFinite(amount) || !Number.isFinite(remainingBalance)) return null;
    const rawMerch = m[4].trim();
    const norm = normalizeSmsMerchant(rawMerch);
    return {
      bank: 'tbc',
      ruleId: 'TBC_CARD_WITH_BALANCE',
      direction: 'outflow',
      kind: /^ATM\b/i.test(rawMerch) ? 'atm_withdrawal' : 'card_payment',
      amount,
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawMerch,
      city: norm.city,
      country: norm.country,
      remainingBalance,
      balanceCurrency: m[6].toUpperCase(),
      accountHint: `card:${m[3]}`,
    };
  }

  // T3: Card payment without Balance (Transit / Fast Tap)
  if (!/\bBalance:/i.test(text)) {
    m = /^(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n\(\*(\d{4})\)\s*\n([^\n]+)/i.exec(text);
    if (m) {
      const amount = parseMoney(m[1]);
      if (!Number.isFinite(amount)) return null;
      const rawMerch = m[4]
        .replace(/\s+\d{2}\/\d{2}\/\d{2,4}\s+\d{2}:\d{2}(?::\d{2})?$/, '')
        .trim();
      const norm = normalizeSmsMerchant(rawMerch);
      return {
        bank: 'tbc',
        ruleId: 'TBC_CARD_NO_BALANCE',
        direction: 'outflow',
        kind: 'card_payment',
        amount,
        currency: m[2].toUpperCase(),
        merchant: norm.merchant,
        merchantRaw: rawMerch,
        city: norm.city,
        country: norm.country,
        remainingBalance: null,
        balanceCurrency: null,
        accountHint: `card:${m[3]}`,
      };
    }
  }

  // T4: Outgoing Money Transfer
  m = /^Money Transfer:\s*\n(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n([^\n]+)/i.exec(text);
  if (m) {
    const amount = parseMoney(m[1]);
    if (!Number.isFinite(amount)) return null;
    return {
      bank: 'tbc',
      ruleId: 'TBC_MONEY_TRANSFER_OUT',
      direction: 'outflow',
      kind: 'transfer_out',
      amount,
      currency: m[2].toUpperCase(),
      merchant: null,
      merchantRaw: null,
      city: null,
      country: null,
      remainingBalance: null,
      balanceCurrency: null,
      accountHint: m[3].trim(),
    };
  }

  // T5: Incoming Deposit Money
  m = /^Deposit Money:\s*(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n([^\n]+)/i.exec(text);
  if (m) {
    const amount = parseMoney(m[1]);
    if (!Number.isFinite(amount)) return null;
    return {
      bank: 'tbc',
      ruleId: 'TBC_DEPOSIT_IN',
      direction: 'inflow',
      kind: 'deposit_in',
      amount,
      currency: m[2].toUpperCase(),
      merchant: null,
      merchantRaw: null,
      city: null,
      country: null,
      remainingBalance: null,
      balanceCurrency: null,
      accountHint: m[3].trim(),
    };
  }

  // T6: Automatic Transfer
  m =
    /Automatic transfer was performed on\s+(\d{2}\/\d{2}\/\d{4})\.\s*Transferred amount\s+(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const amount = parseMoney(m[2]);
    if (!Number.isFinite(amount)) return null;
    return {
      bank: 'tbc',
      ruleId: 'TBC_AUTO_TRANSFER_OUT',
      direction: 'outflow',
      kind: 'transfer_out',
      amount,
      currency: m[3].toUpperCase(),
      merchant: null,
      merchantRaw: null,
      city: null,
      country: null,
      remainingBalance: null,
      balanceCurrency: null,
      accountHint: null,
      explicitDateYmd: dmyToYmd(m[1]),
    };
  }

  return null;
}
