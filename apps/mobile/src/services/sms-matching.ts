import type { Account } from '../db/types';
import type { MatchableAccountTransaction } from '../db/sms-suggestions';
import { round2 } from '../utils/format';
import { convertToBaseCurrency } from './fx-math';
import { parseBankSms, type ParsedBankSms } from './sms-parser';

export const WARMUP_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000; // 14d warmup for exact FX balance delta
export const REVERSAL_PAIR_WINDOW_MS = 24 * 60 * 60 * 1000; // 24h window to pair card holds & reversals
export const HIGH_MATCH_WINDOW_SEC = 6 * 3600; // ±6h or same calendar date -> silent match
export const MEDIUM_EXACT_WINDOW_SEC = 24 * 3600; // ±24h across midnight -> possible duplicate badge
export const MEDIUM_FX_WINDOW_SEC = 12 * 3600; // ±12h + ±3.5% FX estimate -> possible duplicate badge

const LOCATION_BODY_MATCH_WINDOW_MS = 5 * 60 * 1000;
const LOCATION_TIME_MATCH_WINDOW_MS = 90 * 1000;
const FOREGROUND_FRESH_SMS_WINDOW_MS = 90 * 1000;
const FOREGROUND_LOC_MAX_AGE_MS = 2 * 60 * 1000;

export interface SmsMessageLike {
  id: string;
  address: string;
  body: string;
  dateMs: number;
  dateSentMs: number;
}

export interface CapturedLocationLike {
  sender: string;
  bodySnippet: string;
  smsTimestampMs: number;
  receivedAtMs: number;
  latitude: number;
  longitude: number;
}

export interface ForegroundLocationLike {
  latitude: number | null;
  longitude: number | null;
  locationName: string | null;
  updatedAt: number | null;
}

export interface ResolvedSmsLocation {
  latitude: number;
  longitude: number;
  locationName: string | null;
}

export interface AnalyzedSmsItem {
  msg: SmsMessageLike;
  parsed: ParsedBankSms;
  resolvedAmount: number;
  originalAmount: number | null;
  originalCurrency: string | null;
  note: string | null;
}

export interface Pass1SmsAnalysis {
  analyzed: AnalyzedSmsItem[];
  reversedMessages: SmsMessageLike[];
  reversedSmsIds: Set<string>;
  latestAccountBalance: { balance: number; dateMs: number } | null;
}

export function normalizeSmsBodySnippet(body: string): string {
  return body.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 120);
}

export function matchCapturedLocation(
  captured: CapturedLocationLike[],
  sender: string,
  body: string,
  dateMs: number,
  dateSentMs: number,
  foregroundSnapshot?: ForegroundLocationLike | null,
  nowMs = Date.now()
): ResolvedSmsLocation | null {
  const normSender = sender.trim().toLowerCase();
  const normBody = normalizeSmsBodySnippet(body);

  let bestBodyMatch: CapturedLocationLike | null = null;
  let bestBodyDiff = Infinity;
  let bestTimeMatch: CapturedLocationLike | null = null;
  let bestTimeDiff = Infinity;

  for (const stamp of captured) {
    if (stamp.sender.trim().toLowerCase() !== normSender) continue;
    if (!Number.isFinite(stamp.latitude) || !Number.isFinite(stamp.longitude)) continue;

    const minDiff = Math.min(
      Math.abs(stamp.receivedAtMs - dateMs),
      Math.abs(stamp.smsTimestampMs - dateMs),
      dateSentMs > 0 ? Math.abs(stamp.smsTimestampMs - dateSentMs) : Infinity,
      dateSentMs > 0 ? Math.abs(stamp.receivedAtMs - dateSentMs) : Infinity
    );

    if (
      normBody.length > 0 &&
      stamp.bodySnippet === normBody &&
      minDiff <= LOCATION_BODY_MATCH_WINDOW_MS &&
      minDiff < bestBodyDiff
    ) {
      bestBodyMatch = stamp;
      bestBodyDiff = minDiff;
    }

    if (minDiff <= LOCATION_TIME_MATCH_WINDOW_MS && minDiff < bestTimeDiff) {
      bestTimeMatch = stamp;
      bestTimeDiff = minDiff;
    }
  }

  const chosen = bestBodyMatch || bestTimeMatch;
  if (chosen) {
    return {
      latitude: chosen.latitude,
      longitude: chosen.longitude,
      locationName: null,
    };
  }

  // Fallback for foreground arrival only (never stamp current location onto historical SMS)
  if (
    foregroundSnapshot &&
    Math.abs(nowMs - dateMs) <= FOREGROUND_FRESH_SMS_WINDOW_MS &&
    foregroundSnapshot.latitude !== null &&
    foregroundSnapshot.longitude !== null &&
    foregroundSnapshot.updatedAt !== null &&
    nowMs - foregroundSnapshot.updatedAt <= FOREGROUND_LOC_MAX_AGE_MS
  ) {
    return {
      latitude: foregroundSnapshot.latitude,
      longitude: foregroundSnapshot.longitude,
      locationName: foregroundSnapshot.locationName,
    };
  }

  return null;
}

export function shouldTrackBalanceOnAccount(
  account: Pick<Account, 'type' | 'currency'>,
  parsed: Pick<ParsedBankSms, 'kind' | 'remainingBalance' | 'balanceCurrency'>
): boolean {
  if (
    parsed.kind === 'interest_income' &&
    account.type !== 'savings' &&
    account.type !== 'investment'
  ) {
    return false;
  }
  return (
    parsed.remainingBalance !== null &&
    Boolean(parsed.balanceCurrency) &&
    parsed.balanceCurrency!.toUpperCase() === account.currency.toUpperCase()
  );
}

/**
 * Pure Pass-1 analysis: chronological FX balance-delta resolution & 24h reversal pairing.
 */
export function analyzeSmsMessages(
  messages: SmsMessageLike[],
  defaultSender: string,
  account: Pick<Account, 'type' | 'currency'>,
  fxRates: Record<string, number>
): Pass1SmsAnalysis {
  let lastKnownBalance: number | null = null;
  let hasUnbalancedGap = false;
  let latestAccountBalance: { balance: number; dateMs: number } | null = null;

  const analyzed: AnalyzedSmsItem[] = [];
  const reversedMessages: SmsMessageLike[] = [];
  const reversedSmsIds = new Set<string>();

  for (const msg of messages) {
    const parsed = parseBankSms(msg.address || defaultSender, msg.body, true);
    if (!parsed) continue;

    const tracksBalance = shouldTrackBalanceOnAccount(account, parsed);

    if (parsed.kind === 'reversal') {
      reversedSmsIds.add(msg.id);
      reversedMessages.push(msg);

      for (let i = analyzed.length - 1; i >= 0; i--) {
        const cand = analyzed[i];
        if (msg.dateMs - cand.msg.dateMs > REVERSAL_PAIR_WINDOW_MS) break;
        if (reversedSmsIds.has(cand.msg.id)) continue;
        if (
          cand.parsed.direction === 'outflow' &&
          Math.abs(cand.parsed.amount - parsed.amount) < 0.005 &&
          cand.parsed.currency === parsed.currency &&
          (!parsed.merchant || !cand.parsed.merchant || cand.parsed.merchant === parsed.merchant)
        ) {
          reversedSmsIds.add(cand.msg.id);
          reversedMessages.push(cand.msg);
          break;
        }
      }

      if (tracksBalance) {
        lastKnownBalance = parsed.remainingBalance!;
        hasUnbalancedGap = false;
        latestAccountBalance = { balance: parsed.remainingBalance!, dateMs: msg.dateMs };
      }
      continue;
    }

    let resolvedAmount = parsed.amount;
    let originalAmount: number | null = null;
    let originalCurrency: string | null = null;
    const noteParts: string[] = [];

    if (parsed.currency.toUpperCase() !== account.currency.toUpperCase()) {
      originalAmount = parsed.amount;
      originalCurrency = parsed.currency.toUpperCase();

      let usedExactDelta = false;
      if (lastKnownBalance !== null && !hasUnbalancedGap && tracksBalance) {
        const signedDiff =
          parsed.direction === 'outflow'
            ? lastKnownBalance - parsed.remainingBalance!
            : parsed.remainingBalance! - lastKnownBalance;
        const roundedDelta = round2(signedDiff);
        if (roundedDelta > 0) {
          resolvedAmount = roundedDelta;
          noteParts.push(`Original: ${parsed.amount.toFixed(2)} ${parsed.currency}`);
          usedExactDelta = true;
        }
      }

      if (!usedExactDelta) {
        const est = convertToBaseCurrency(
          parsed.amount,
          parsed.currency,
          account.currency,
          fxRates
        );
        resolvedAmount = Math.max(0.01, round2(est));
        noteParts.push(`Original: ${parsed.amount.toFixed(2)} ${parsed.currency} (FX est.)`);
      }
    }

    if (parsed.serviceAccountId) {
      noteParts.push(`Service ID: ${parsed.serviceAccountId}`);
    }

    if (tracksBalance) {
      lastKnownBalance = parsed.remainingBalance!;
      hasUnbalancedGap = false;
      latestAccountBalance = { balance: parsed.remainingBalance!, dateMs: msg.dateMs };
    } else if (
      parsed.kind !== 'interest_income' ||
      account.type === 'savings' ||
      account.type === 'investment'
    ) {
      hasUnbalancedGap = true;
    }

    analyzed.push({
      msg,
      parsed,
      resolvedAmount,
      originalAmount,
      originalCurrency,
      note: noteParts.length > 0 ? noteParts.join(' • ') : null,
    });
  }

  return { analyzed, reversedMessages, reversedSmsIds, latestAccountBalance };
}

export function findBalanceSyncCutoff(
  analyzed: AnalyzedSmsItem[],
  account: Pick<Account, 'type' | 'currency' | 'balance' | 'initial_balance'>,
  txnCount: number,
  latestFinnTxnSec: number
): number {
  if (txnCount === 0 && Math.abs(account.initial_balance) < 0.01) {
    return -1;
  }
  const appBal = round2(account.balance ?? 0);

  for (let i = analyzed.length - 1; i >= 0; i--) {
    const cand = analyzed[i];
    if (!shouldTrackBalanceOnAccount(account, cand.parsed)) continue;
    const candSec = Math.floor(cand.msg.dateMs / 1000);
    const hasNewerFinnTxns =
      latestFinnTxnSec > 0 && latestFinnTxnSec > candSec + HIGH_MATCH_WINDOW_SEC;
    if (!hasNewerFinnTxns && Math.abs(cand.parsed.remainingBalance! - appBal) < 0.01) {
      return cand.msg.dateMs;
    }
  }
  return -1;
}

export function findHighConfidenceMatch(
  candidates: MatchableAccountTransaction[],
  claimedIds: Set<string>,
  direction: 'inflow' | 'outflow',
  amount: number,
  txnDate: string,
  smsEpochSec: number
): MatchableAccountTransaction | null {
  let best: MatchableAccountTransaction | null = null;
  let bestDiffSec = Infinity;

  for (const t of candidates) {
    if (claimedIds.has(t.id)) continue;
    if (t.effectiveDirection !== direction) continue;
    if (Math.abs(t.amount - amount) >= 0.015) continue;

    const diffSec = Math.abs(t.timestamp_unix - smsEpochSec);
    if (t.date === txnDate || diffSec <= HIGH_MATCH_WINDOW_SEC) {
      if (diffSec < bestDiffSec) {
        best = t;
        bestDiffSec = diffSec;
      }
    }
  }
  return best;
}

export function findMediumConfidenceMatch(
  candidates: MatchableAccountTransaction[],
  claimedIds: Set<string>,
  possibleClaimedIds: Set<string>,
  direction: 'inflow' | 'outflow',
  amount: number,
  isCrossCurrency: boolean,
  txnDate: string,
  smsEpochSec: number
): MatchableAccountTransaction | null {
  let best: MatchableAccountTransaction | null = null;
  let bestDiffSec = Infinity;

  for (const t of candidates) {
    if (claimedIds.has(t.id) || possibleClaimedIds.has(t.id)) continue;
    if (t.effectiveDirection !== direction) continue;

    const diffSec = Math.abs(t.timestamp_unix - smsEpochSec);
    const exactAmt = Math.abs(t.amount - amount) < 0.015;
    const approxFxAmt =
      isCrossCurrency &&
      Math.abs(t.amount - amount) / Math.max(amount, 0.01) <= 0.035 &&
      (t.date === txnDate || diffSec <= MEDIUM_FX_WINDOW_SEC);

    if ((exactAmt && diffSec <= MEDIUM_EXACT_WINDOW_SEC) || approxFxAmt) {
      if (diffSec < bestDiffSec) {
        best = t;
        bestDiffSec = diffSec;
      }
    }
  }
  return best;
}
