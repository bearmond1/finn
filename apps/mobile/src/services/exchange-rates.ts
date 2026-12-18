import { getMetaValue, setMetaValue } from '@/db/settings';
import { safeJsonParse } from '@/utils/errors';
import { buildFallbackRates, convertToBaseCurrency } from './fx-math';

export { convertToBaseCurrency, buildFallbackRates };

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const FETCH_TIMEOUT_MS = 8_000;
const API_BASE = 'https://open.er-api.com/v6/latest';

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

const inFlightByBase = new Map<string, Promise<ExchangeRatesResult>>();

function isCachedEntry(value: unknown): value is CachedEntry {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { timestamp?: unknown; rates?: unknown };
  return (
    typeof candidate.timestamp === 'number' &&
    Boolean(candidate.rates) &&
    typeof candidate.rates === 'object'
  );
}

function readCachedRates(base: string): CachedEntry | null {
  try {
    const raw = getMetaValue(`fx_rates_${base.toUpperCase()}`);
    return safeJsonParse<CachedEntry | null>(raw, null, isCachedEntry);
  } catch {
    return null;
  }
}

function writeCachedRates(base: string, rates: Record<string, number>): void {
  try {
    const entry: CachedEntry = { timestamp: Date.now(), rates };
    setMetaValue(`fx_rates_${base.toUpperCase()}`, JSON.stringify(entry));
  } catch (e) {
    console.warn('Failed to cache FX rates:', e);
  }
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

  const existing = inFlightByBase.get(base);
  if (existing) {
    return existing;
  }

  const req = (async (): Promise<ExchangeRatesResult> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;
    try {
      const resp = await fetch(
        `${API_BASE}/${encodeURIComponent(base)}`,
        controller ? { signal: controller.signal } : undefined
      );
      if (resp.ok) {
        const json = (await resp.json()) as {
          result?: string;
          rates?: Record<string, number>;
        };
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
      // Offline or timeout: fall through to stale cache or built-in fallback
    } finally {
      if (timer) clearTimeout(timer);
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
  })().finally(() => {
    inFlightByBase.delete(base);
  });

  inFlightByBase.set(base, req);
  return req;
}
