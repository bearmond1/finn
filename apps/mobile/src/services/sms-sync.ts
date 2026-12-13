import { PermissionsAndroid, Platform } from 'react-native';

import {
  getAccount,
  getAccountSmsBinding,
  listSmsBindings,
  updateAccountSmsBalance,
} from '@/db/repo';
import {
  getAccountSmsStatusMap,
  guessCategoryForSms,
  markSmsReversed,
  upsertSmsSuggestion,
} from '@/db/sms';
import { Account, TransactionType } from '@/db/types';
import { convertToBaseCurrency, getCachedOrFallbackRates } from '@/services/exchange-rates';
import { parseBankSms, ParsedBankSms } from '@/services/sms-parser';
import { FinnSmsNative, NativeSmsMessage, NativeSmsThread } from '../../modules/finn-sms';

const WARMUP_LOOKBACK_MS = 14 * 24 * 60 * 60 * 1000; // 14 days warmup for exact FX balance delta
const REVERSAL_PAIR_WINDOW_MS = 24 * 60 * 60 * 1000; // 24h window to pair card holds & reversals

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
    const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
    if (already) return true;
    const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_SMS, {
      title: 'Allow SMS Transaction Suggestions',
      message:
        'Finn reads only the bank SMS thread you bind to an account to suggest transactions and check account balances locally on your phone.',
      buttonPositive: 'Allow',
      buttonNegative: 'Cancel',
    });
    return status === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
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
  // Prevent Credo savings-deposit interest SMS (deposit:73315212) on a shared "CREDO BANK"
  // thread from overwriting a checking/credit card account's balance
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

    // Rule #3: Do NOT record card verification holds & reversals
    if (parsed.kind === 'reversal') {
      reversedSmsIds.add(msg.id);
      markSmsReversed(account.id, msg.id, msg.address || binding.sender_address, msg.dateMs, msg.body);

      // Pair and suppress the matching recent outflow hold on this thread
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

    // Rule #1: Cross-currency spend -> record exact account-currency balance delta when available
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

  // Pass 2: Emit new suggestions on or after binding.min_date_ms
  let inserted = 0;
  for (const item of analyzed) {
    if (item.msg.dateMs < binding.min_date_ms) continue;
    if (reversedSmsIds.has(item.msg.id)) continue;
    if (existingMap.has(item.msg.id)) continue;
    // Skip deposit interest on a non-savings checking card binding
    if (
      item.parsed.kind === 'interest_income' &&
      account.type !== 'savings' &&
      account.type !== 'investment'
    ) {
      continue;
    }

    const txnType: TransactionType = item.parsed.direction === 'inflow' ? 'income' : 'expense';
    const localDt = formatLocalDateAndTime(item.msg.dateMs);
    const txnDate = item.parsed.explicitDateYmd || localDt.date;
    const categoryId = guessCategoryForSms(
      account.id,
      txnType,
      item.resolvedAmount,
      item.parsed.merchant,
      item.parsed.kind
    );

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
      categoryId,
      remainingBalance: item.parsed.remainingBalance,
      balanceCurrency: item.parsed.balanceCurrency,
      note: item.note,
      rawBody: item.msg.body,
      ruleId: item.parsed.ruleId,
      status: 'pending',
    });
    inserted += 1;
  }

  return inserted;
}

let syncInFlight: Promise<number> | null = null;

export async function syncBoundSmsThreads(targetAccountId?: string): Promise<number> {
  if (!isAndroidSmsSupported()) return 0;
  const hasPerm = await checkSmsPermission();
  if (!hasPerm) return 0;

  if (syncInFlight && !targetAccountId) {
    return syncInFlight;
  }

  const run = async () => {
    try {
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
