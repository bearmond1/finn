import { normalizeSmsMerchant } from './merchant';
import { dmyToYmd, parseMoney, type ParsedBankSms } from './types';

export const CREDO_SENDERS = new Set(['CREDO BANK', 'CREDO', 'MYCREDO', 'CREDOBANK']);

/**
 * Hermes-safe Credo Bank SMS parser (positional capture groups only).
 */
export function tryParseCredoBody(text: string): ParsedBankSms | null {
  if (/^#?\s*SMS Code:\s*\d+/i.test(text)) return null;

  // C1: Card Payment (with or without Balance)
  let m =
    /^Payment:\s*(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n(?:Card N\s*\*{2,4}\s*(\d{4})|\(Card ending:\s*(\d{4})\))\s*\n([^\n]+)/i.exec(
      text
    );
  if (m) {
    const amount = parseMoney(m[1]);
    if (!Number.isFinite(amount)) return null;
    const bal = /^Balance:\s*(-?\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})/im.exec(text);
    const remainingBalance = bal ? parseMoney(bal[1]) : null;
    const rawMerch = m[5].trim();
    const norm = normalizeSmsMerchant(rawMerch);
    return {
      bank: 'credo',
      ruleId: 'CREDO_CARD_PAYMENT',
      direction: 'outflow',
      kind: 'card_payment',
      amount,
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawMerch,
      city: norm.city,
      country: norm.country,
      remainingBalance: remainingBalance !== null && Number.isFinite(remainingBalance) ? remainingBalance : null,
      balanceCurrency: bal ? bal[2].toUpperCase() : null,
      accountHint: `card:${m[3] || m[4]}`,
    };
  }

  // C2: Service / Utility Payment
  m =
    /^Service\/utility payment\s*\nAmount:\s*(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3});?\s*\nService:\s*([^,\n]+?)(?:,\s*ID:\s*([^\n;]+))?\s*\nBalance:\s*(-?\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const amount = parseMoney(m[1]);
    const remainingBalance = parseMoney(m[5]);
    if (!Number.isFinite(amount) || !Number.isFinite(remainingBalance)) return null;
    const rawService = m[3].trim();
    const norm = normalizeSmsMerchant(rawService);
    return {
      bank: 'credo',
      ruleId: 'CREDO_UTILITY_PAYMENT',
      direction: 'outflow',
      kind: 'utility_payment',
      amount,
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawService,
      city: null,
      country: null,
      remainingBalance,
      balanceCurrency: m[6].toUpperCase(),
      accountHint: 'credo:current',
      serviceAccountId: m[4]?.trim() || null,
    };
  }

  // C3: Outgoing Transfer
  m =
    /^Outgoing transfer\s*\nAmount:\s*(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3});?\s*\nBalance:\s*(-?\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const amount = parseMoney(m[1]);
    const remainingBalance = parseMoney(m[3]);
    if (!Number.isFinite(amount) || !Number.isFinite(remainingBalance)) return null;
    return {
      bank: 'credo',
      ruleId: 'CREDO_OUTGOING_TRANSFER',
      direction: 'outflow',
      kind: 'transfer_out',
      amount,
      currency: m[2].toUpperCase(),
      merchant: null,
      merchantRaw: null,
      city: null,
      country: null,
      remainingBalance,
      balanceCurrency: m[4].toUpperCase(),
      accountHint: 'credo:current',
    };
  }

  // C4: Incoming Bank Transfer
  m =
    /^Incoming transfer\s*\nAmount:\s*(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3});?\s*\n(?:From sender:\s*([^;\n]*);?\s*\n)?Balance:\s*(-?\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const amount = parseMoney(m[1]);
    const remainingBalance = parseMoney(m[4]);
    if (!Number.isFinite(amount) || !Number.isFinite(remainingBalance)) return null;
    const rawSender = m[3]?.trim() || null;
    const norm = normalizeSmsMerchant(rawSender);
    return {
      bank: 'credo',
      ruleId: 'CREDO_INCOMING_TRANSFER',
      direction: 'inflow',
      kind: 'transfer_in',
      amount,
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawSender,
      city: null,
      country: null,
      remainingBalance,
      balanceCurrency: m[5].toUpperCase(),
      accountHint: 'credo:current',
    };
  }

  // C5: Card Refund
  m =
    /^Incoming transfer:\s*(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})\s+card N\s*\*{2,4}\s*(\d{4})\s*\n\s*(.+?)\s+Balance:\s*(-?\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const amount = parseMoney(m[1]);
    const remainingBalance = parseMoney(m[5]);
    if (!Number.isFinite(amount) || !Number.isFinite(remainingBalance)) return null;
    const rawMerch = m[4].trim();
    const norm = normalizeSmsMerchant(rawMerch);
    return {
      bank: 'credo',
      ruleId: 'CREDO_CARD_REFUND',
      direction: 'inflow',
      kind: 'refund',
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

  // C6: Accrued Deposit Interest
  m =
    /^Accrued interest on your\s+(\d+)\s+deposit,\s*(\d{2}\/\d{2}\/\d{4}),\s*\n?amount\s+(\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3});?\s*Available Balance:\s*(-?\d[\d,]*(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const amount = parseMoney(m[3]);
    const remainingBalance = parseMoney(m[5]);
    if (!Number.isFinite(amount) || !Number.isFinite(remainingBalance)) return null;
    return {
      bank: 'credo',
      ruleId: 'CREDO_DEPOSIT_INTEREST',
      direction: 'inflow',
      kind: 'interest_income',
      amount,
      currency: m[4].toUpperCase(),
      merchant: null,
      merchantRaw: null,
      city: null,
      country: null,
      remainingBalance,
      balanceCurrency: m[6].toUpperCase(),
      accountHint: `deposit:${m[1]}`,
      explicitDateYmd: dmyToYmd(m[2]),
    };
  }

  return null;
}
