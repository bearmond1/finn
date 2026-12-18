export type SmsBankId = 'tbc' | 'credo';
export type SmsDirection = 'outflow' | 'inflow';
export type SmsEventKind =
  | 'card_payment'
  | 'atm_withdrawal'
  | 'utility_payment'
  | 'transfer_out'
  | 'transfer_in'
  | 'deposit_in'
  | 'refund'
  | 'reversal'
  | 'interest_income';

export interface ParsedBankSms {
  bank: SmsBankId;
  ruleId: string;
  direction: SmsDirection;
  kind: SmsEventKind;
  amount: number;
  currency: string;
  merchant: string | null;
  merchantRaw: string | null;
  city: string | null;
  country: string | null;
  remainingBalance: number | null;
  balanceCurrency: string | null;
  accountHint: string | null;
  serviceAccountId?: string | null;
  explicitDateYmd?: string | null; // YYYY-MM-DD when SMS specifies a backdated execution date
}

export function parseMoney(raw: string): number {
  const num = parseFloat(raw.replace(/,/g, ''));
  return Number.isFinite(num) ? num : NaN;
}

export function dmyToYmd(dmy: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dmy.trim());
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}
