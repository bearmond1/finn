import { normalizeSmsMerchant } from './sms-parsers/merchant';
import { CREDO_SENDERS, tryParseCredoBody } from './sms-parsers/credo';
import { TBC_SENDERS, tryParseTbcBody } from './sms-parsers/tbc';
import type { ParsedBankSms, SmsBankId, SmsDirection, SmsEventKind } from './sms-parsers/types';

export { normalizeSmsMerchant };
export type { ParsedBankSms, SmsBankId, SmsDirection, SmsEventKind };

export function detectBankSender(address: string): {
  supported: boolean;
  bank: SmsBankId | null;
  label: string | null;
} {
  const norm = address.trim().toUpperCase();
  if (TBC_SENDERS.has(norm)) {
    return { supported: true, bank: 'tbc', label: 'TBC Bank' };
  }
  if (CREDO_SENDERS.has(norm)) {
    return { supported: true, bank: 'credo', label: 'Credo Bank' };
  }
  return { supported: false, bank: null, label: null };
}

export function parseBankSms(
  sender: string,
  body: string,
  allowBoundFallback = false
): ParsedBankSms | null {
  const text = body.replace(/\r\n/g, '\n').trim();
  if (!text) return null;

  const detected = detectBankSender(sender);
  if (detected.bank === 'tbc') {
    return tryParseTbcBody(text);
  }
  if (detected.bank === 'credo') {
    return tryParseCredoBody(text);
  }

  if (allowBoundFallback) {
    return tryParseTbcBody(text) || tryParseCredoBody(text);
  }

  return null;
}
