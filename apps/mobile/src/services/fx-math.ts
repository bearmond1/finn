// Last-resort offline fallback (approximate units per 1 USD) when device has never fetched live rates
export const FALLBACK_PER_USD: Record<string, number> = {
  USD: 1,
  EUR: 0.92,
  GBP: 0.79,
  CHF: 0.88,
  CAD: 1.38,
  AUD: 1.53,
  JPY: 152,
  CNY: 7.22,
  AMD: 388,
  GEL: 2.72,
  RUB: 96,
  UAH: 41.2,
  KZT: 495,
  TRY: 34.5,
  AED: 3.6725,
  PLN: 4.02,
  INR: 84.4,
  BRL: 5.75,
  ILS: 3.72,
  KRW: 1390,
  SGD: 1.34,
  HKD: 7.78,
  SEK: 10.7,
  NOK: 11.0,
  DKK: 6.87,
  CZK: 23.4,
  HUF: 375,
  RON: 4.58,
  MXN: 20.1,
  THB: 34.2,
  VND: 25300,
  AZN: 1.7,
  BYN: 3.28,
  UZS: 12800,
  RSD: 108,
  BGN: 1.8,
  ZAR: 18.0,
};

export function buildFallbackRates(base: string): Record<string, number> {
  const up = base.toUpperCase();
  const basePerUsd = FALLBACK_PER_USD[up] ?? 1;
  const out: Record<string, number> = {};
  for (const [code, perUsd] of Object.entries(FALLBACK_PER_USD)) {
    out[code] = perUsd / basePerUsd;
  }
  out[up] = 1;
  return out;
}

/**
 * Converts an amount from `fromCurrency` into `baseCurrency`.
 * `rates` maps `1 baseCurrency -> rates[code] units of code`.
 */
export function convertToBaseCurrency(
  amount: number,
  fromCurrency: string,
  baseCurrency: string,
  rates: Record<string, number>
): number {
  const from = fromCurrency.toUpperCase();
  const base = baseCurrency.toUpperCase();
  if (from === base) return amount;

  const rate = rates[from];
  if (rate && Number.isFinite(rate) && rate > 0) {
    return amount / rate;
  }

  // Secondary cross-rate fallback via built-in USD table
  const fromUsd = FALLBACK_PER_USD[from];
  const baseUsd = FALLBACK_PER_USD[base];
  if (fromUsd && baseUsd) {
    return (amount / fromUsd) * baseUsd;
  }

  return amount;
}

export function roundRate(rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return 1;
  return Math.round(rate * 1_000_000) / 1_000_000;
}

export function isCrossCurrency(
  txnCurrency: string | null | undefined,
  accountCurrency: string | null | undefined
): boolean {
  if (!txnCurrency || !accountCurrency) return false;
  return txnCurrency.trim().toUpperCase() !== accountCurrency.trim().toUpperCase();
}

/**
 * Returns `1 fromCurrency = rate * toCurrency` using `ratesForToCurrency`
 * (where `ratesForToCurrency` maps `1 toCurrency -> rates[code] units of code`).
 */
export function getExchangeRateBetween(
  fromCurrency: string,
  toCurrency: string,
  ratesForToCurrency: Record<string, number>
): number {
  const from = fromCurrency.trim().toUpperCase();
  const to = toCurrency.trim().toUpperCase();
  if (!from || !to || from === to) return 1;
  const convertedOne = convertToBaseCurrency(1, from, to, ratesForToCurrency);
  return roundRate(convertedOne > 0 ? convertedOne : 1);
}

export function computeConvertedAmount(amount: number, exchangeRate: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(exchangeRate)) return 0;
  return Math.round(amount * exchangeRate * 100) / 100;
}

export function computeExchangeRate(amount: number, convertedAmount: number): number {
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(convertedAmount) || convertedAmount <= 0) {
    return 1;
  }
  return roundRate(convertedAmount / amount);
}

export function formatExchangeRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '1';
  const rounded = roundRate(rate);
  if (rounded >= 100) return String(Math.round(rounded * 100) / 100);
  return rounded.toFixed(6).replace(/\.?0+$/, '');
}
