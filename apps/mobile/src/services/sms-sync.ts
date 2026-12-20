import * as Location from 'expo-location';

import { getAccount } from '@/db/accounts';
import { listCategoriesRaw } from '@/db/categories';
import { getDatabase } from '@/db/sqlite';
import {
  enrichTransactionPayeeIfBlank,
  getAccountSmsBinding,
  getAccountSmsStatusMap,
  getAccountTransactionStats,
  guessCategoryForSms,
  listMatchableTransactionsForAccount,
  listSmsBindings,
  markSmsReversed,
  updateAccountSmsBalance,
  updateSmsSuggestionLocation,
  upsertSmsSuggestion,
  type UpsertSmsSuggestionInput,
} from '@/db/sms';
import { TransactionType } from '@/db/types';
import { getCachedOrFallbackRates } from '@/services/exchange-rates';
import { getLocationSnapshot } from '@/services/location';
import {
  analyzeSmsMessages,
  findBalanceSyncCutoff,
  findHighConfidenceMatch,
  findMediumConfidenceMatch,
  matchCapturedLocation,
  WARMUP_LOOKBACK_MS,
  type AnalyzedSmsItem,
} from '@/services/sms-matching';
import {
  checkBackgroundLocationPermission,
  checkSmsPermission,
  ensureReceiveSmsPermissionOnce,
  fetchDeviceSmsThreads,
  isAndroidSmsSupported,
  requestBackgroundLocationPermission,
  requestSmsPermission,
  syncWatchedSmsSenders,
} from '@/services/sms-permissions';
import { formatLocalDateAndTime } from '@/utils/datetime';
import { formatGeocodePlace } from '@/utils/geo';
import { FinnSmsNative } from '../../modules/finn-sms';

export {
  isAndroidSmsSupported,
  checkSmsPermission,
  requestSmsPermission,
  syncWatchedSmsSenders,
  checkBackgroundLocationPermission,
  requestBackgroundLocationPermission,
  fetchDeviceSmsThreads,
};

function scheduleSuggestionReverseGeocode(
  suggestionId: string,
  latitude: number,
  longitude: number
): void {
  Location.reverseGeocodeAsync({ latitude, longitude })
    .then((places) => {
      if (!places || places.length === 0) return;
      const formatted = formatGeocodePlace(places[0]);
      if (formatted) {
        updateSmsSuggestionLocation(suggestionId, latitude, longitude, formatted);
      }
    })
    .catch(() => {
      // Offline or geocoder unavailable; coordinates remain saved
    });
}

function buildBaseSuggestionPayload(
  item: AnalyzedSmsItem,
  accountId: string,
  accountCurrency: string,
  defaultSender: string,
  txnDate: string,
  txnTime: string,
  txnType: TransactionType
): UpsertSmsSuggestionInput {
  return {
    smsId: item.msg.id,
    accountId,
    senderAddress: item.msg.address || defaultSender,
    smsDateMs: item.msg.dateMs,
    date: txnDate,
    time: txnTime,
    type: txnType,
    amount: item.resolvedAmount,
    currency: accountCurrency,
    originalAmount: item.originalAmount,
    originalCurrency: item.originalCurrency,
    merchant: item.parsed.merchant,
    merchantRaw: item.parsed.merchantRaw,
    remainingBalance: item.parsed.remainingBalance,
    balanceCurrency: item.parsed.balanceCurrency,
    note: item.note,
    rawBody: item.msg.body,
    ruleId: item.parsed.ruleId,
  };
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
  const foregroundSnap = getLocationSnapshot();
  const activeCategories = listCategoriesRaw(false);

  // Pure Pass 1: FX balance deltas & reversal pairing
  const { analyzed, reversedMessages, reversedSmsIds, latestAccountBalance } = analyzeSmsMessages(
    messages,
    binding.sender_address,
    account,
    fxRates
  );

  // Layer 3: Balance-Sync Short-Circuit
  const balanceSyncedUpToMs = findBalanceSyncCutoff(
    analyzed,
    account,
    stats.count,
    stats.latestTimestampUnix ?? 0
  );

  const db = getDatabase();
  const nowIso = new Date().toISOString();
  const geocodeQueue: Array<{ id: string; lat: number; lon: number }> = [];
  let inserted = 0;

  // Execute all Pass-1/Pass-2 SQLite mutations atomically in one transaction
  db.withTransactionSync(() => {
    for (const rev of reversedMessages) {
      markSmsReversed(
        account.id,
        rev.id,
        rev.address || binding.sender_address,
        rev.dateMs,
        rev.body
      );
    }

    if (latestAccountBalance) {
      updateAccountSmsBalance(
        account.id,
        latestAccountBalance.balance,
        account.currency,
        latestAccountBalance.dateMs
      );
    }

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
      if (existingEntry && existingEntry.status !== 'pending') {
        continue;
      }

      const txnType: TransactionType = item.parsed.direction === 'inflow' ? 'income' : 'expense';
      const localDt = formatLocalDateAndTime(item.msg.dateMs);
      const txnDate = item.parsed.explicitDateYmd || localDt.date;
      const smsEpochSec = Math.floor(item.msg.dateMs / 1000);
      const basePayload = buildBaseSuggestionPayload(
        item,
        account.id,
        account.currency,
        binding.sender_address,
        txnDate,
        localDt.time,
        txnType
      );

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
            ...basePayload,
            status: 'matched_existing',
            transactionId: highMatch.id,
          });
        }
        continue;
      }

      // Layer 3: Balance-Sync Short-Circuit
      if (balanceSyncedUpToMs > 0 && item.msg.dateMs <= balanceSyncedUpToMs) {
        if (existingEntry) {
          db.runSync(
            "UPDATE sms_suggestions SET status = 'matched_existing', updated_at = ? WHERE id = ?;",
            [nowIso, existingEntry.id]
          );
        } else {
          upsertSmsSuggestion({
            ...basePayload,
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

      const smsLoc = matchCapturedLocation(
        capturedLocations,
        item.msg.address || binding.sender_address,
        item.msg.body,
        item.msg.dateMs,
        item.msg.dateSentMs,
        foregroundSnap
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
            geocodeQueue.push({
              id: existingEntry.id,
              lat: smsLoc.latitude,
              lon: smsLoc.longitude,
            });
          }
        }
        continue;
      }

      const categoryId = guessCategoryForSms(
        account.id,
        txnType,
        item.resolvedAmount,
        item.parsed.merchant,
        item.parsed.kind,
        activeCategories,
        {
          date: txnDate,
          time: localDt.time,
          smsDateMs: item.msg.dateMs,
          latitude: smsLoc?.latitude ?? null,
          longitude: smsLoc?.longitude ?? null,
        }
      );

      const newSuggestionId = upsertSmsSuggestion({
        ...basePayload,
        categoryId,
        predictedCategoryId: categoryId,
        status: 'pending',
        duplicateOfTxnId: mediumMatch ? mediumMatch.id : null,
        locationName: smsLoc?.locationName ?? null,
        latitude: smsLoc?.latitude ?? null,
        longitude: smsLoc?.longitude ?? null,
      });

      if (newSuggestionId) {
        if (smsLoc && !smsLoc.locationName) {
          geocodeQueue.push({
            id: newSuggestionId,
            lat: smsLoc.latitude,
            lon: smsLoc.longitude,
          });
        }
        inserted += 1;
      }
    }
  });

  for (const job of geocodeQueue) {
    scheduleSuggestionReverseGeocode(job.id, job.lat, job.lon);
  }

  return inserted;
}

let syncInFlight: Promise<number> | null = null;
let syncQueueTail: Promise<void> = Promise.resolve();

export async function syncBoundSmsThreads(targetAccountId?: string): Promise<number> {
  if (!isAndroidSmsSupported()) return 0;
  const hasPerm = await checkSmsPermission();
  if (!hasPerm) return 0;
  await ensureReceiveSmsPermissionOnce();

  if (syncInFlight && !targetAccountId) {
    return syncInFlight;
  }

  const execute = async (): Promise<number> => {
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

  // Serialize targeted syncs behind any active sync so two passes never race on the same DB rows
  const chained = syncQueueTail.then(execute);
  syncQueueTail = chained.then(
    () => undefined,
    () => undefined
  );

  if (!targetAccountId) {
    syncInFlight = chained.finally(() => {
      syncInFlight = null;
    });
    return syncInFlight;
  }

  return chained;
}
