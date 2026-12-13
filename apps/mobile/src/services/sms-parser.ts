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

const TBC_SENDERS = new Set(['TBC SMS', 'TBC', 'TBC BANK', 'TBCBANK']);
const CREDO_SENDERS = new Set(['CREDO BANK', 'CREDO', 'MYCREDO', 'CREDOBANK']);

const TRANSIT_MAP: Record<string, string> = {
  TBCTPBUS: 'Tbilisi Bus',
  TBCTPMIN: 'Tbilisi Minibus',
  TBCTPCCA: 'Tbilisi Cable Car',
  TBCTPRUB: 'Tbilisi Transit',
  METRO_TBILISI: 'Tbilisi Metro',
};

const BRAND_MAP: Record<string, string> = {
  yandexgo: 'Yandex Go',
  'yandex go': 'Yandex Go',
  youtubepremium: 'YouTube Premium',
  'google one': 'Google One',
  'iherb iherb.com': 'iHerb',
  'temu.com': 'Temu',
  'ozon.com': 'Ozon',
  ozon: 'Ozon',
};

const ACRONYMS = new Set(['GPP', 'GPC', 'SPAR', 'TB9', 'SKA', 'ATM', 'TBC', 'JSC']);

function parseMoney(raw: string): number {
  return parseFloat(raw.replace(/,/g, ''));
}

function dmyToYmd(dmy: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dmy.trim());
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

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

export function normalizeSmsMerchant(raw: string | null | undefined): {
  merchant: string | null;
  city: string | null;
  country: string | null;
} {
  if (!raw || !raw.trim()) return { merchant: null, city: null, country: null };

  let s = raw.trim();
  let city: string | null = null;
  let country: string | null = null;

  const gtIdx = s.indexOf('>');
  if (gtIdx !== -1) {
    const right = s.slice(gtIdx + 1).trim();
    s = s.slice(0, gtIdx).trim();
    const locMatch = /^(.+?)\s+([A-Z]{2})$/.exec(right);
    if (locMatch) {
      city = locMatch[1].trim().replace(/\s+/g, ' ');
      country = locMatch[2];
    }
  }

  const transit = TRANSIT_MAP[s.toUpperCase()];
  if (transit) return { merchant: transit, city, country };

  const pspMatch =
    /^(?:LTD\s+)?(?:KEEPZ\.ME|GOOGLE|APPLE\.COM\/BILL|PAYPAL)\s*\*\s*(.+)$/i.exec(s);
  if (pspMatch) s = pspMatch[1].trim();

  if (/^ATM\b/i.test(s)) {
    return {
      merchant: s.replace(/\(\s*/g, ' (').replace(/\s+/g, ' ').trim(),
      city,
      country,
    };
  }

  let cleaned = s
    .replace(/^p\/e\s+/i, '')
    .replace(/^(?:LTD|LLC|JSC)\s+/i, '')
    .replace(/\s+(?:LTD|LLC|JSC)$/i, '')
    .replace(/\(\s*/g, ' (')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) cleaned = s;

  const mapped = BRAND_MAP[cleaned.toLowerCase()];
  if (mapped) return { merchant: mapped, city, country };

  if (cleaned === cleaned.toUpperCase() || cleaned === cleaned.toLowerCase()) {
    cleaned = cleaned
      .split(' ')
      .map((w) => {
        const bare = w.replace(/[()#0-9]/g, '').toUpperCase();
        if (ACRONYMS.has(bare)) return w.toUpperCase();
        if (w.startsWith('(') && w.length > 1) {
          return '(' + w[1].toUpperCase() + w.slice(2).toLowerCase();
        }
        return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      })
      .join(' ');
  }

  return { merchant: cleaned, city, country };
}

function tryParseTbcBody(text: string): ParsedBankSms | null {
  if (
    /^Code:\s*\d+/i.test(text) ||
    /\b(?:was\s+declined|declined|insufficient\s+funds)\b/i.test(text) ||
    /^you['’]ve\s+earned\s+[\d.,]+\s*[A-Z]{3}\b/i.test(text) ||
    /\b(?:TBC SMS Code:|verification code is|ready for Google Pay|password has been changed|accessed your Digital Bank|deposit has been renewed)\b/i.test(
      text
    )
  ) {
    return null;
  }

  // T1: Reversal
  let m =
    /^Reversal:\s*\n([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n\(\*(\d{4})\)\s*\n([^\n]+?)\s*\nBalance:\s*(-?[\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const rawMerch = m[4].trim();
    const norm = normalizeSmsMerchant(rawMerch);
    return {
      bank: 'tbc',
      ruleId: 'TBC_REVERSAL',
      direction: 'inflow',
      kind: 'reversal',
      amount: parseMoney(m[1]),
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawMerch,
      city: norm.city,
      country: norm.country,
      remainingBalance: parseMoney(m[5]),
      balanceCurrency: m[6].toUpperCase(),
      accountHint: `card:${m[3]}`,
    };
  }

  // T2: Card payment / ATM withdrawal with Balance
  m =
    /^([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n\(\*(\d{4})\)\s*\n([^\n]+?)\s*\nBalance:\s*(-?[\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const rawMerch = m[4].trim();
    const norm = normalizeSmsMerchant(rawMerch);
    return {
      bank: 'tbc',
      ruleId: 'TBC_CARD_WITH_BALANCE',
      direction: 'outflow',
      kind: /^ATM\b/i.test(rawMerch) ? 'atm_withdrawal' : 'card_payment',
      amount: parseMoney(m[1]),
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawMerch,
      city: norm.city,
      country: norm.country,
      remainingBalance: parseMoney(m[5]),
      balanceCurrency: m[6].toUpperCase(),
      accountHint: `card:${m[3]}`,
    };
  }

  // T3: Card payment without Balance (Transit / Fast Tap)
  if (!/\bBalance:/i.test(text)) {
    m = /^([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n\(\*(\d{4})\)\s*\n([^\n]+)/i.exec(text);
    if (m) {
      const rawMerch = m[4]
        .replace(/\s+\d{2}\/\d{2}\/\d{2,4}\s+\d{2}:\d{2}(?::\d{2})?$/, '')
        .trim();
      const norm = normalizeSmsMerchant(rawMerch);
      return {
        bank: 'tbc',
        ruleId: 'TBC_CARD_NO_BALANCE',
        direction: 'outflow',
        kind: 'card_payment',
        amount: parseMoney(m[1]),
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
  m = /^Money Transfer:\s*\n([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n([^\n]+)/i.exec(text);
  if (m) {
    return {
      bank: 'tbc',
      ruleId: 'TBC_MONEY_TRANSFER_OUT',
      direction: 'outflow',
      kind: 'transfer_out',
      amount: parseMoney(m[1]),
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
  m = /^Deposit Money:\s*([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n([^\n]+)/i.exec(text);
  if (m) {
    return {
      bank: 'tbc',
      ruleId: 'TBC_DEPOSIT_IN',
      direction: 'inflow',
      kind: 'deposit_in',
      amount: parseMoney(m[1]),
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
    /Automatic transfer was performed on\s+(\d{2}\/\d{2}\/\d{4})\.\s*Transferred amount\s+([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    return {
      bank: 'tbc',
      ruleId: 'TBC_AUTO_TRANSFER_OUT',
      direction: 'outflow',
      kind: 'transfer_out',
      amount: parseMoney(m[2]),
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

function tryParseCredoBody(text: string): ParsedBankSms | null {
  if (/^#?\s*SMS Code:\s*\d+/i.test(text)) return null;

  // C1: Card Payment (with or without Balance)
  let m =
    /^Payment:\s*([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})\s*\n(?:Card N\s*\*{2,4}\s*(\d{4})|\(Card ending:\s*(\d{4})\))\s*\n([^\n]+)/i.exec(
      text
    );
  if (m) {
    const bal = /^Balance:\s*(-?[\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})/im.exec(text);
    const rawMerch = m[5].trim();
    const norm = normalizeSmsMerchant(rawMerch);
    return {
      bank: 'credo',
      ruleId: 'CREDO_CARD_PAYMENT',
      direction: 'outflow',
      kind: 'card_payment',
      amount: parseMoney(m[1]),
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawMerch,
      city: norm.city,
      country: norm.country,
      remainingBalance: bal ? parseMoney(bal[1]) : null,
      balanceCurrency: bal ? bal[2].toUpperCase() : null,
      accountHint: `card:${m[3] || m[4]}`,
    };
  }

  // C2: Service / Utility Payment
  m =
    /^Service\/utility payment\s*\nAmount:\s*([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3});?\s*\nService:\s*([^,\n]+?)(?:,\s*ID:\s*([^\n;]+))?\s*\nBalance:\s*(-?[\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const rawService = m[3].trim();
    const norm = normalizeSmsMerchant(rawService);
    return {
      bank: 'credo',
      ruleId: 'CREDO_UTILITY_PAYMENT',
      direction: 'outflow',
      kind: 'utility_payment',
      amount: parseMoney(m[1]),
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawService,
      city: null,
      country: null,
      remainingBalance: parseMoney(m[5]),
      balanceCurrency: m[6].toUpperCase(),
      accountHint: 'credo:current',
      serviceAccountId: m[4]?.trim() || null,
    };
  }

  // C3: Outgoing Transfer
  m =
    /^Outgoing transfer\s*\nAmount:\s*([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3});?\s*\nBalance:\s*(-?[\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    return {
      bank: 'credo',
      ruleId: 'CREDO_OUTGOING_TRANSFER',
      direction: 'outflow',
      kind: 'transfer_out',
      amount: parseMoney(m[1]),
      currency: m[2].toUpperCase(),
      merchant: null,
      merchantRaw: null,
      city: null,
      country: null,
      remainingBalance: parseMoney(m[3]),
      balanceCurrency: m[4].toUpperCase(),
      accountHint: 'credo:current',
    };
  }

  // C4: Incoming Bank Transfer
  m =
    /^Incoming transfer\s*\nAmount:\s*([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3});?\s*\n(?:From sender:\s*([^;\n]*);?\s*\n)?Balance:\s*(-?[\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const rawSender = m[3]?.trim() || null;
    const norm = normalizeSmsMerchant(rawSender);
    return {
      bank: 'credo',
      ruleId: 'CREDO_INCOMING_TRANSFER',
      direction: 'inflow',
      kind: 'transfer_in',
      amount: parseMoney(m[1]),
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawSender,
      city: null,
      country: null,
      remainingBalance: parseMoney(m[4]),
      balanceCurrency: m[5].toUpperCase(),
      accountHint: 'credo:current',
    };
  }

  // C5: Card Refund
  m =
    /^Incoming transfer:\s*([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})\s+card N\s*\*{2,4}\s*(\d{4})\s*\n\s*(.+?)\s+Balance:\s*(-?[\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    const rawMerch = m[4].trim();
    const norm = normalizeSmsMerchant(rawMerch);
    return {
      bank: 'credo',
      ruleId: 'CREDO_CARD_REFUND',
      direction: 'inflow',
      kind: 'refund',
      amount: parseMoney(m[1]),
      currency: m[2].toUpperCase(),
      merchant: norm.merchant,
      merchantRaw: rawMerch,
      city: norm.city,
      country: norm.country,
      remainingBalance: parseMoney(m[5]),
      balanceCurrency: m[6].toUpperCase(),
      accountHint: `card:${m[3]}`,
    };
  }

  // C6: Accrued Deposit Interest
  m =
    /^Accrued interest on your\s+(\d+)\s+deposit,\s*(\d{2}\/\d{2}\/\d{4}),\s*\n?amount\s+([\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3});?\s*Available Balance:\s*(-?[\d,]+(?:\.\d{1,2})?)\s*([A-Z]{3})/i.exec(
      text
    );
  if (m) {
    return {
      bank: 'credo',
      ruleId: 'CREDO_DEPOSIT_INTEREST',
      direction: 'inflow',
      kind: 'interest_income',
      amount: parseMoney(m[3]),
      currency: m[4].toUpperCase(),
      merchant: null,
      merchantRaw: null,
      city: null,
      country: null,
      remainingBalance: parseMoney(m[5]),
      balanceCurrency: m[6].toUpperCase(),
      accountHint: `deposit:${m[1]}`,
      explicitDateYmd: dmyToYmd(m[2]),
    };
  }

  return null;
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
