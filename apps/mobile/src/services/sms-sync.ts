import { PermissionsAndroid, Platform } from 'react-native';
import * as Location from 'expo-location';

import {
  getAccount,
  getAccountSmsBinding,
  getAccountTransactionStats,
  listSmsBindings,
  updateAccountSmsBalance,
} from '@/db/repo';
import { getDatabase } from '@/db/sqlite';
import {
  enrichTransactionPayeeIfBlank,
  getAccountSmsStatusMap,
  guessCategoryForSms,
  listMatchableTransactionsForAccount,
  markSmsReversed,
  MatchableAccountTransaction,
  updateSmsSuggestionLocation,
  upsertSmsSuggestion,
} from '@/db/sms';
import { Account, TransactionType } from '@/db/types';
import { convertToBaseCurrency, getCachedOrFallbackRates } from '@/services/exchange-rates';
import { getLocationSnapshot } from '@/services/location';
import { parseBankSms, ParsedBankSms } from '@/services/sms-parser';
import {
  FinnSmsNative,
  NativeSmsCapturedLocation,
  NativeSmsMessage,
  NativeSmsThread,
} from '../../modules/finn-sms';

const WARMUP_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000; // 14d warmup for exact FX balance delta
const REVERSAL_PAIR_WINDOW_MS = 24 * 60 * 60 * 1000; // 24h window to pair card holds & reversals
const HIGH_MATCH_WINDOW_SEC = 6 * 3600; // ±6h or same calendar date -> silent match
const MEDIUM_EXACT_WINDOW_SEC = 24 * 3600; // ±24h across midnight -> possible duplicate badge
const MEDIUM_FX_WINDOW_SEC = 12 * 3600; // ±12h + ±3.5% FX estimate -> possible duplicate badge

export function isAndroidSmsSupported(): boolean {
  return Platform.OS === 'android' && Boolean(FinnSmsNative);
}

export async function checkSmsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
  } catch {
    return false;
  }
}

export async function requestSmsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const readGranted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
    const receiveGranted = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.RECEIVE_SMS
    );
    if (readGranted && receiveGranted) return true;

    const results = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.READ_SMS,
      PermissionsAndroid.PERMISSIONS.RECEIVE_SMS,
    ]);
    return (
      results[PermissionsAndroid.PERMISSIONS.READ_SMS] === PermissionsAndroid.RESULTS.GRANTED
    );
  } catch {
    return false;
  }
}

export async function syncWatchedSmsSenders(): Promise<void> {
  if (!isAndroidSmsSupported() || !FinnSmsNative) return;
  try {
    const bindings = listSmsBindings();
    const senders = Array.from(
      new Set(bindings.map((b) => b.sender_address.trim()).filter(Boolean))
    );
    await FinnSmsNative.setWatchedSenders(senders);
  } catch (e) {
    console.warn('Could not sync watched SMS senders:', e);
  }
}

export async function checkBackgroundLocationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const perm = await Location.getBackgroundPermissionsAsync();
    return perm.status === 'granted';
  } catch {
    return false;
  }
}

export async function requestBackgroundLocationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const fg = await Location.getForegroundPermissionsAsync();
    if (fg.status !== 'granted') {
      const reqFg = await Location.requestForegroundPermissionsAsync();
      if (reqFg.status !== 'granted') return false;
    }
    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status === 'granted') return true;
    const reqBg = await Location.requestBackgroundPermissionsAsync();
    return reqBg.status === 'granted';
  } catch {
    return false;
  }
}

const LOCATION_BODY_MATCH_WINDOW_MS = 5 * 60 * 1000;
const LOCATION_TIME_MATCH_WINDOW_MS = 90 * 1000;
const FOREGROUND_FRESH_SMS_WINDOW_MS = 90 * 1000;
const FOREGROUND_LOC_MAX_AGE_MS = 2 * 60 * 1000;

function normalizeSmsBodySnippet(body: string): string {
  return body.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 120);
}

interface ResolvedSmsLocation {
  latitude: number;
  longitude: number;
  locationName: string | null;
}

function findCapturedLocationForSms(
  captured: NativeSmsCapturedLocation[],
  sender: string,
  body: string,
  dateMs: number,
  dateSentMs: number
): ResolvedSmsLocation | null {
  const normSender = sender.trim().toLowerCase();
  const normBody = normalizeSmsBodySnippet(body);

  let bestBodyMatch: NativeSmsCapturedLocation | null = null;
  let bestBodyDiff = Infinity;
  let bestTimeMatch: NativeSmsCapturedLocation | null = null;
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
  const nowMs = Date.now();
  if (Math.abs(nowMs - dateMs) <= FOREGROUND_FRESH_SMS_WINDOW_MS) {
    const snap = getLocationSnapshot();
    if (
      snap.latitude !== null &&
      snap.longitude !== null &&
      snap.updatedAt !== null &&
      nowMs - snap.updatedAt <= FOREGROUND_LOC_MAX_AGE_MS
    ) {
      return {
        latitude: snap.latitude,
        longitude: snap.longitude,
        locationName: snap.locationName,
      };
    }
  }

  return null;
}

function scheduleSuggestionReverseGeocode(
  suggestionId: string,
  latitude: number,
  longitude: number
): void {
  Location.reverseGeocodeAsync({ latitude, longitude })
    .then((places) => {
      if (!places || places.length === 0) return;
      const place = places[0];
      const parts = [place.name, place.street, place.city]
        .map((p) => (p || '').trim())
        .filter(Boolean);
      const unique = Array.from(new Set(parts));
      const formatted = unique.length > 0 ? unique.slice(0, 2).join(', ') : null;
      if (formatted) {
        updateSmsSuggestionLocation(suggestionId, latitude, longitude, formatted);
      }
    })
    .catch(() => {
      // Offline or geocoder unavailable; coordinates remain saved
    });
}

export async function fetchDeviceSmsThreads(maxScan = 3000): Promise<NativeSmsThread[]> {
  if (!FinnSmsNative) return [];
  const granted = await requestSmsPermission();
  if (!granted) {
    throw new Error('SMS permission is required to list threads.');
  }
  return FinnSmsNative.listThreads(maxScan);
}

function formatLocalDateAndTime(epochMs: number): { date: string; time: string } {
  const d = new Date(epochMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return { date, time };
}

interface AnalyzedItem {
  msg: NativeSmsMessage;
  parsed: ParsedBankSms;
  resolvedAmount: number;
  originalAmount: number | null;
  originalCurrency: string | null;
  note: string | null;
}

function shouldTrackBalanceOnAccount(account: Account, parsed: ParsedBankSms): boolean {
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

function findHighConfidenceMatch(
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

function findMediumConfidenceMatch(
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

async function syncSingleAccountBinding(accountId: string): Promise<number> {
  if (!FinnSmsNative) return 0;
  const binding = getAccountSmsBinding(accountId);
  if (!binding) return 0;
  const account = getAccount(accountId);
  if (!account || account.archived) return 0;

  const querySinceMs = Math.max(0, binding.min_date_ms - WARMUP_LOOKBACK_MS);
  const messages = await FinnSmsNative.listMessages(
    binding.thread_id,
    binding.sender_address,
    querySinceMs,
    1000
  );
  if (messages.length === 0) return 0;

  const fxRates = getCachedOrFallbackRates(account.currency).rates;
  const existingMap = getAccountSmsStatusMap(account.id);
  const stats = getAccountTransactionStats(account.id);
  const { transactions: matchableTxns, alreadyLinkedTxnIds } =
    listMatchableTransactionsForAccount(account.id);
  const claimedIds = new Set<string>(alreadyLinkedTxnIds);
  const possibleClaimedIds = new Set<string>();
  const capturedLocations = await FinnSmsNative.getCapturedLocations().catch(() => []);

  let lastKnownBalance: number | null = null;
  let hasUnbalancedGap = false;
  let latestAccountBalance: { balance: number; dateMs: number } | null = null;

  const analyzed: AnalyzedItem[] = [];
  const reversedSmsIds = new Set<string>();

  // Pass 1: Chronological FX delta computation + hold/reversal pairing
  for (const msg of messages) {
    const parsed = parseBankSms(msg.address || binding.sender_address, msg.body, true);
    if (!parsed) continue;

    const tracksBalance = shouldTrackBalanceOnAccount(account, parsed);

    if (parsed.kind === 'reversal') {
      reversedSmsIds.add(msg.id);
      markSmsReversed(
        account.id,
        msg.id,
        msg.address || binding.sender_address,
        msg.dateMs,
        msg.body
      );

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
          markSmsReversed(
            account.id,
            cand.msg.id,
            cand.msg.address || binding.sender_address,
            cand.msg.dateMs,
            cand.msg.body
          );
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
        const roundedDelta = Math.round(signedDiff * 100) / 100;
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
        resolvedAmount = Math.max(0.01, Math.round(est * 100) / 100);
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

  if (latestAccountBalance) {
    updateAccountSmsBalance(
      account.id,
      latestAccountBalance.balance,
      account.currency,
      latestAccountBalance.dateMs
    );
  }

  // Layer 3: Balance-Sync Short-Circuit
  // If the account already has transactions or non-zero balance, and an SMS's reported
  // Balance matches Finn's current account balance (±0.01) with no newer Finn transactions
  // recorded >6h after it, all SMS up to that point are already accounted for in Finn's ledger.
  let balanceSyncedUpToMs = -1;
  const appBal = Math.round((account.balance ?? 0) * 100) / 100;
  const latestFinnTxnSec = stats.latestTimestampUnix ?? 0;

  if (stats.count > 0 || Math.abs(account.initial_balance) >= 0.01) {
    for (let i = analyzed.length - 1; i >= 0; i--) {
      const cand = analyzed[i];
      if (!shouldTrackBalanceOnAccount(account, cand.parsed)) continue;
      const candSec = Math.floor(cand.msg.dateMs / 1000);
      const hasNewerFinnTxns =
        latestFinnTxnSec > 0 && latestFinnTxnSec > candSec + HIGH_MATCH_WINDOW_SEC;
      if (!hasNewerFinnTxns && Math.abs(cand.parsed.remainingBalance! - appBal) < 0.01) {
        balanceSyncedUpToMs = cand.msg.dateMs;
        break;
      }
    }
  }

  const db = getDatabase();
  const nowIso = new Date().toISOString();

  // Pass 2: Deduplicate against existing manual transactions (1-to-1), enrich blank payees,
  // apply balance short-circuit, and emit remaining suggestions
  let inserted = 0;

  for (const item of analyzed) {
    if (item.msg.dateMs < binding.min_date_ms) continue;
    if (reversedSmsIds.has(item.msg.id)) continue;
    if (
      item.parsed.kind === 'interest_income' &&
      account.type !== 'savings' &&
      account.type !== 'investment'
    ) {
      continue;
    }

    const existingEntry = existingMap.get(item.msg.id);
    // Skip already resolved items; re-check 'pending' items in case user just added a manual match
    if (existingEntry && existingEntry.status !== 'pending') {
      continue;
    }

    const txnType: TransactionType = item.parsed.direction === 'inflow' ? 'income' : 'expense';
    const localDt = formatLocalDateAndTime(item.msg.dateMs);
    const txnDate = item.parsed.explicitDateYmd || localDt.date;
    const smsEpochSec = Math.floor(item.msg.dateMs / 1000);

    // Layer 2 (High Confidence) + Layer 4 (Payee Enrichment)
    const highMatch = findHighConfidenceMatch(
      matchableTxns,
      claimedIds,
      item.parsed.direction,
      item.resolvedAmount,
      txnDate,
      smsEpochSec
    );

    if (highMatch) {
      claimedIds.add(highMatch.id);
      enrichTransactionPayeeIfBlank(highMatch.id, item.parsed.merchant);

      if (existingEntry) {
        db.runSync(
          "UPDATE sms_suggestions SET status = 'matched_existing', transaction_id = ?, updated_at = ? WHERE id = ?;",
          [highMatch.id, nowIso, existingEntry.id]
        );
      } else {
        upsertSmsSuggestion({
          smsId: item.msg.id,
          accountId: account.id,
          senderAddress: item.msg.address || binding.sender_address,
          smsDateMs: item.msg.dateMs,
          date: txnDate,
          time: localDt.time,
          type: txnType,
          amount: item.resolvedAmount,
          currency: account.currency,
          originalAmount: item.originalAmount,
          originalCurrency: item.originalCurrency,
          merchant: item.parsed.merchant,
          merchantRaw: item.parsed.merchantRaw,
          remainingBalance: item.parsed.remainingBalance,
          balanceCurrency: item.parsed.balanceCurrency,
          note: item.note,
          rawBody: item.msg.body,
          ruleId: item.parsed.ruleId,
          status: 'matched_existing',
          transactionId: highMatch.id,
        });
      }
      continue;
    }

    // Layer 3: Balance-Sync Short-Circuit (already reflected in current account balance)
    if (balanceSyncedUpToMs > 0 && item.msg.dateMs <= balanceSyncedUpToMs) {
      if (existingEntry) {
        db.runSync(
          "UPDATE sms_suggestions SET status = 'matched_existing', updated_at = ? WHERE id = ?;",
          [nowIso, existingEntry.id]
        );
      } else {
        upsertSmsSuggestion({
          smsId: item.msg.id,
          accountId: account.id,
          senderAddress: item.msg.address || binding.sender_address,
          smsDateMs: item.msg.dateMs,
          date: txnDate,
          time: localDt.time,
          type: txnType,
          amount: item.resolvedAmount,
          currency: account.currency,
          originalAmount: item.originalAmount,
          originalCurrency: item.originalCurrency,
          merchant: item.parsed.merchant,
          merchantRaw: item.parsed.merchantRaw,
          remainingBalance: item.parsed.remainingBalance,
          balanceCurrency: item.parsed.balanceCurrency,
          note: item.note,
          rawBody: item.msg.body,
          ruleId: item.parsed.ruleId,
          status: 'matched_existing',
        });
      }
      continue;
    }

    // Layer 2 (Medium Confidence): Keep in Suggested list with "Possible duplicate" badge
    const mediumMatch = findMediumConfidenceMatch(
      matchableTxns,
      claimedIds,
      possibleClaimedIds,
      item.parsed.direction,
      item.resolvedAmount,
      Boolean(item.originalCurrency),
      txnDate,
      smsEpochSec
    );
    if (mediumMatch) {
      possibleClaimedIds.add(mediumMatch.id);
    }

    const smsLoc = findCapturedLocationForSms(
      capturedLocations,
      item.msg.address || binding.sender_address,
      item.msg.body,
      item.msg.dateMs,
      item.msg.dateSentMs
    );

    if (existingEntry) {
      db.runSync(
        'UPDATE sms_suggestions SET duplicate_of_txn_id = ?, updated_at = ? WHERE id = ?;',
        [mediumMatch ? mediumMatch.id : null, nowIso, existingEntry.id]
      );
      if (existingEntry.latitude == null && smsLoc) {
        updateSmsSuggestionLocation(
          existingEntry.id,
          smsLoc.latitude,
          smsLoc.longitude,
          smsLoc.locationName
        );
        if (!smsLoc.locationName) {
          scheduleSuggestionReverseGeocode(existingEntry.id, smsLoc.latitude, smsLoc.longitude);
        }
      }
      continue;
    }

    const categoryId = guessCategoryForSms(
      account.id,
      txnType,
      item.resolvedAmount,
      item.parsed.merchant,
      item.parsed.kind
    );

    const newSuggestionId = upsertSmsSuggestion({
      smsId: item.msg.id,
      accountId: account.id,
      senderAddress: item.msg.address || binding.sender_address,
      smsDateMs: item.msg.dateMs,
      date: txnDate,
      time: localDt.time,
      type: txnType,
      amount: item.resolvedAmount,
      currency: account.currency,
      originalAmount: item.originalAmount,
      originalCurrency: item.originalCurrency,
      merchant: item.parsed.merchant,
      merchantRaw: item.parsed.merchantRaw,
      categoryId,
      remainingBalance: item.parsed.remainingBalance,
      balanceCurrency: item.parsed.balanceCurrency,
      note: item.note,
      rawBody: item.msg.body,
      ruleId: item.parsed.ruleId,
      status: 'pending',
      duplicateOfTxnId: mediumMatch ? mediumMatch.id : null,
      locationName: smsLoc?.locationName ?? null,
      latitude: smsLoc?.latitude ?? null,
      longitude: smsLoc?.longitude ?? null,
    });
    if (smsLoc && !smsLoc.locationName) {
      scheduleSuggestionReverseGeocode(newSuggestionId, smsLoc.latitude, smsLoc.longitude);
    }
    inserted += 1;
  }

  return inserted;
}

let receiveSmsPromptedThisSession = false;

async function ensureReceiveSmsPermissionOnce(): Promise<void> {
  if (Platform.OS !== 'android' || receiveSmsPromptedThisSession) return;
  try {
    const granted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS);
    if (granted) {
      receiveSmsPromptedThisSession = true;
      return;
    }
    receiveSmsPromptedThisSession = true;
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS);
  } catch {
    // Best effort
  }
}

let syncInFlight: Promise<number> | null = null;

export async function syncBoundSmsThreads(targetAccountId?: string): Promise<number> {
  if (!isAndroidSmsSupported()) return 0;
  const hasPerm = await checkSmsPermission();
  if (!hasPerm) return 0;
  await ensureReceiveSmsPermissionOnce();

  if (syncInFlight && !targetAccountId) {
    return syncInFlight;
  }

  const run = async () => {
    try {
      await syncWatchedSmsSenders();
      if (targetAccountId) {
        return await syncSingleAccountBinding(targetAccountId);
      }
      const bindings = listSmsBindings();
      let total = 0;
      for (const b of bindings) {
        total += await syncSingleAccountBinding(b.account_id);
      }
      return total;
    } catch (e) {
      console.error('Error syncing bound SMS threads:', e);
      return 0;
    }
  };

  if (targetAccountId) {
    return run();
  }

  syncInFlight = run().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}
