import { getDatabase } from '@/db/sqlite';

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const API_BASE = 'https://open.er-api.com/v6/latest';

// Last-resort offline fallback (approximate units per 1 USD) when device has never fetched live rates
const FALLBACK_PER_USD: Record<string, number> = {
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

export interface ExchangeRatesResult {
  base: string;
  rates: Record<string, number>;
  updatedAt: number | null;
  source: 'live' | 'cache' | 'fallback';
}

interface CachedEntry {
  timestamp: number;
  rates: Record<string, number>;
}

function readCachedRates(base: string): CachedEntry | null {
  try {
    const db = getDatabase();
    const row = db.getFirstSync<{ value: string }>(
      'SELECT value FROM sync_meta WHERE key = ?;',
      [`fx_rates_${base.toUpperCase()}`]
    );
    if (!row) return null;
    const parsed = JSON.parse(row.value) as CachedEntry;
    if (parsed && parsed.rates && typeof parsed.timestamp === 'number') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedRates(base: string, rates: Record<string, number>) {
  try {
    const db = getDatabase();
    const entry: CachedEntry = { timestamp: Date.now(), rates };
    db.runSync(
      'INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?);',
      [`fx_rates_${base.toUpperCase()}`, JSON.stringify(entry)]
    );
  } catch (e) {
    console.warn('Failed to cache FX rates:', e);
  }
}

function buildFallbackRates(base: string): Record<string, number> {
  const up = base.toUpperCase();
  const basePerUsd = FALLBACK_PER_USD[up] ?? 1;
  const out: Record<string, number> = {};
  for (const [code, perUsd] of Object.entries(FALLBACK_PER_USD)) {
    out[code] = perUsd / basePerUsd;
  }
  out[up] = 1;
  return out;
}

export function getCachedOrFallbackRates(baseCurrency: string): ExchangeRatesResult {
  const base = baseCurrency.toUpperCase();
  const cached = readCachedRates(base);
  if (cached) {
    return {
      base,
      rates: cached.rates,
      updatedAt: cached.timestamp,
      source: 'cache',
    };
  }
  return {
    base,
    rates: buildFallbackRates(base),
    updatedAt: null,
    source: 'fallback',
  };
}

export async function getExchangeRates(
  baseCurrency: string,
  forceRefresh = false
): Promise<ExchangeRatesResult> {
  const base = baseCurrency.toUpperCase();
  const cached = readCachedRates(base);

  if (!forceRefresh && cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    return {
      base,
      rates: cached.rates,
      updatedAt: cached.timestamp,
      source: 'cache',
    };
  }

  try {
    const resp = await fetch(`${API_BASE}/${encodeURIComponent(base)}`);
    if (resp.ok) {
      const json = await resp.json();
      if (json && json.result === 'success' && json.rates) {
        writeCachedRates(base, json.rates);
        return {
          base,
          rates: json.rates,
          updatedAt: Date.now(),
          source: 'live',
        };
      }
    }
  } catch {
    // Offline: fall through to stale cache or built-in fallback
  }

  if (cached) {
    return {
      base,
      rates: cached.rates,
      updatedAt: cached.timestamp,
      source: 'cache',
    };
  }

  return {
    base,
    rates: buildFallbackRates(base),
    updatedAt: null,
    source: 'fallback',
  };
}

/**
 * Convert an amount from `fromCurrency` into `baseCurrency`.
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
