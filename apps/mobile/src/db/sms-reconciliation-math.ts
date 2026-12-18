import { round2 } from '../utils/format';

export const MIN_BALANCE_ADJUSTMENT_DIFF = 1.0;

export interface PendingSmsDeltaItem {
  signedDelta: number;
  smsDateMs: number;
  isPossibleDup: boolean;
}

export function subsetMatchesTargetCents(
  deltasCents: number[],
  targetCents: number,
  toleranceCents = 5
): boolean {
  const reachable = new Set<number>([0]);
  for (const d of deltasCents) {
    if (d === 0) continue;
    const next: number[] = [];
    for (const prev of reachable) {
      const s = prev + d;
      if (Math.abs(s - targetCents) <= toleranceCents) return true;
      if (reachable.size + next.length < 4096) {
        next.push(s);
      }
    }
    for (const s of next) {
      reachable.add(s);
    }
  }
  return false;
}

export function isDiffExplainedByPending(
  rawDiff: number,
  pending: PendingSmsDeltaItem[],
  smsDateMs: number
): boolean {
  if (pending.length === 0) return false;

  const sumOf = (items: PendingSmsDeltaItem[]) =>
    round2(items.reduce((acc, item) => acc + item.signedDelta, 0));

  const upTo = smsDateMs > 0 ? pending.filter((p) => p.smsDateMs <= smsDateMs) : pending;
  const nonDup = pending.filter((p) => !p.isPossibleDup);
  const upToNonDup = upTo.filter((p) => !p.isPossibleDup);

  // 1. Total sums (all pending, non-dup pending, and up-to-balance-timestamp subsets)
  for (const candidateSum of [sumOf(upTo), sumOf(upToNonDup), sumOf(pending), sumOf(nonDup)]) {
    if (Math.abs(rawDiff - candidateSum) < MIN_BALANCE_ADJUSTMENT_DIFF) {
      return true;
    }
  }

  // 2. Any single pending suggestion explains the difference within < 1 unit
  for (const p of pending) {
    if (Math.abs(rawDiff - p.signedDelta) < MIN_BALANCE_ADJUSTMENT_DIFF) {
      return true;
    }
  }

  // 3. Any exact subset of pending suggestions (up to 16 items, ±0.05 tol) explains the difference
  if (pending.length >= 2 && pending.length <= 16) {
    const targetCents = Math.round(rawDiff * 100);
    const allCents = pending.map((p) => Math.round(p.signedDelta * 100));
    if (subsetMatchesTargetCents(allCents, targetCents, 5)) {
      return true;
    }
  }

  return false;
}

/**
 * Evaluates whether a balance mismatch warning should be surfaced after accounting for
 * pending SMS suggestions. Returns null when no adjustment is warranted.
 */
export function computeEffectiveBalanceDiff(
  appBal: number,
  smsBal: number,
  pendingItems: PendingSmsDeltaItem[],
  smsDateMs: number
): { effectiveDiff: number; accountedPendingDelta: number } | null {
  const rawDiff = round2(smsBal - appBal);
  if (Math.abs(rawDiff) < MIN_BALANCE_ADJUSTMENT_DIFF) {
    return null;
  }

  if (isDiffExplainedByPending(rawDiff, pendingItems, smsDateMs)) {
    return null;
  }

  const upToItems =
    smsDateMs > 0 ? pendingItems.filter((p) => p.smsDateMs <= smsDateMs) : pendingItems;
  const upToNonDupDelta = round2(
    upToItems.filter((p) => !p.isPossibleDup).reduce((sum, p) => sum + p.signedDelta, 0)
  );
  const upToAllDelta = round2(upToItems.reduce((sum, p) => sum + p.signedDelta, 0));

  let accountedPendingDelta = upToNonDupDelta;
  if (
    Math.abs(upToAllDelta - upToNonDupDelta) >= 0.01 &&
    Math.abs(rawDiff - upToAllDelta) < Math.abs(rawDiff - upToNonDupDelta) &&
    (rawDiff - upToAllDelta) * rawDiff >= 0
  ) {
    accountedPendingDelta = upToAllDelta;
  }

  const effectiveDiff = round2(rawDiff - accountedPendingDelta);
  if (Math.abs(effectiveDiff) < MIN_BALANCE_ADJUSTMENT_DIFF) {
    return null;
  }

  return { effectiveDiff, accountedPendingDelta };
}
