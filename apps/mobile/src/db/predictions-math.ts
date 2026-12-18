import type { TransactionType } from './types';
import { haversineMeters } from '../utils/geo';

export const MIN_LOCATION_GUESS_MATCHES = 3;

export interface LocationGuess {
  accountId: string | null;
  accountName: string | null;
  type: TransactionType | null;
  categoryId: string | null;
  categoryName: string | null;
  matchCount: number;
  radiusMeters: number;
}

export interface AccountGuess {
  type: TransactionType | null;
  categoryId: string | null;
  matchCount: number;
}

export interface AmountGuess {
  type: TransactionType | null;
  categoryId: string | null;
  categoryName: string | null;
  matchCount: number;
}

export interface SpendingPlacePin {
  id: string;
  latitude: number;
  longitude: number;
  label: string;
  totalByCurrency: Record<string, number>;
  transactionCount: number;
  transactions: Array<{
    id: string;
    amount: number;
    currency: string;
    payee: string | null;
    category_name: string | null;
    category_icon: string | null;
    date: string;
  }>;
}

export interface GeoExpenseCandidate {
  id: string;
  amount: number;
  currency: string;
  payee: string | null;
  location_name: string | null;
  latitude: number;
  longitude: number;
  date: string;
  category_name: string | null;
  category_icon: string | null;
}

/**
 * Picks the most frequent id (mode), tie-broken by latest timestamp_unix.
 */
export function pickTypicalId(
  items: Array<{ id: string; timestamp: number }>
): string | null {
  if (items.length === 0) return null;
  const counts = new Map<string, { count: number; latestTs: number }>();
  for (const item of items) {
    const prev = counts.get(item.id);
    if (prev) {
      prev.count += 1;
      if (item.timestamp > prev.latestTs) prev.latestTs = item.timestamp;
    } else {
      counts.set(item.id, { count: 1, latestTs: item.timestamp });
    }
  }
  let bestId: string | null = null;
  let bestCount = -1;
  let bestTs = -1;
  for (const [id, stat] of counts.entries()) {
    if (stat.count > bestCount || (stat.count === bestCount && stat.latestTs > bestTs)) {
      bestId = id;
      bestCount = stat.count;
      bestTs = stat.latestTs;
    }
  }
  return bestId;
}

/**
 * Clusters geo-tagged expense rows within `clusterMeters` into map pins.
 */
export function clusterSpendingPlaces(
  rows: GeoExpenseCandidate[],
  clusterMeters = 25
): SpendingPlacePin[] {
  const pins: SpendingPlacePin[] = [];

  for (const row of rows) {
    const lat = Number(row.latitude);
    const lon = Number(row.longitude);
    const amount = Number(row.amount);
    const curr = String(row.currency).toUpperCase();

    let cluster = pins.find(
      (p) => haversineMeters(p.latitude, p.longitude, lat, lon) <= clusterMeters
    );

    if (!cluster) {
      cluster = {
        id: String(row.id),
        latitude: lat,
        longitude: lon,
        label: row.location_name || row.payee || row.category_name || 'Spending spot',
        totalByCurrency: {},
        transactionCount: 0,
        transactions: [],
      };
      pins.push(cluster);
    }

    cluster.totalByCurrency[curr] = (cluster.totalByCurrency[curr] || 0) + amount;
    cluster.transactionCount += 1;
    cluster.transactions.push({
      id: String(row.id),
      amount,
      currency: curr,
      payee: row.payee || null,
      category_name: row.category_name || null,
      category_icon: row.category_icon || null,
      date: String(row.date),
    });
  }

  return pins;
}
