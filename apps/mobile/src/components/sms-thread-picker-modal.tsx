import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import {
  AccountTransactionStats,
  bindAccountSmsThread,
  getAccountTransactionStats,
} from '@/db/repo';
import { Account, AccountSmsBinding } from '@/db/types';
import { detectBankSender, parseBankSms } from '@/services/sms-parser';
import {
  fetchDeviceSmsThreads,
  isAndroidSmsSupported,
  syncBoundSmsThreads,
  syncWatchedSmsSenders,
} from '@/services/sms-sync';
import { getErrorMessage } from '@/utils/errors';
import {
  BASE_LOOKBACK_OPTIONS,
  computeMinDateMs,
  type LookbackPreset,
} from '@/utils/sms-lookback';
import type { NativeSmsThread } from '../../modules/finn-sms';
import { KeyboardSheetModal } from './keyboard-sheet-modal';
import { EnrichedSmsThread, SmsThreadCard } from './sms/sms-thread-card';

interface SmsThreadPickerModalProps {
  visible: boolean;
  account: Account | null;
  currentBinding?: AccountSmsBinding | null;
  onBound: () => void;
  onClose: () => void;
}

export function SmsThreadPickerModal({
  visible,
  account,
  currentBinding,
  onBound,
  onClose,
}: SmsThreadPickerModalProps) {
  const [threads, setThreads] = useState<NativeSmsThread[]>([]);
  const [loading, setLoading] = useState(false);
  const [bindingBusy, setBindingBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [lookback, setLookback] = useState<LookbackPreset>('7d');
  const [txnStats, setTxnStats] = useState<AccountTransactionStats | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  const loadSeqRef = useRef(0);

  const loadThreads = useCallback(async () => {
    if (!isAndroidSmsSupported()) {
      setErrorMsg('SMS inbox reading is available on Android devices.');
      return;
    }
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await fetchDeviceSmsThreads(3500);
      if (seq !== loadSeqRef.current) return;
      setThreads(list);
    } catch (e: unknown) {
      if (seq !== loadSeqRef.current) return;
      setErrorMsg(
        getErrorMessage(e, 'Could not read SMS threads. Please allow SMS permission.')
      );
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (visible && account) {
      setSearch('');
      setExpandedKey(null);
      const stats = getAccountTransactionStats(account.id);
      setTxnStats(stats);
      setLookback(stats.count > 0 && stats.latestTimestampUnix ? 'since_last' : '7d');
      loadThreads();
    } else {
      loadSeqRef.current += 1;
    }
  }, [visible, account, loadThreads]);

  const lookbackOptions = useMemo(() => {
    if (txnStats && txnStats.count > 0 && txnStats.latestTimestampUnix) {
      const timeSuffix = txnStats.latestDate
        ? ` (${txnStats.latestDate.slice(5)}${txnStats.latestTime ? ` ${txnStats.latestTime.slice(0, 5)}` : ''})`
        : '';
      return [
        { key: 'since_last' as LookbackPreset, label: `Since last entry${timeSuffix}` },
        ...BASE_LOOKBACK_OPTIONS,
      ];
    }
    return BASE_LOOKBACK_OPTIONS;
  }, [txnStats]);

  const enrichedThreads = useMemo<EnrichedSmsThread[]>(() => {
    return threads.map((t) => {
      const senderInfo = detectBankSender(t.address);
      const previewSamples = (t.sampleBodies || []).slice(0, 3).map((body) => ({
        body,
        parsed: parseBankSms(t.address, body, true),
      }));
      const hasParsedSample = previewSamples.some((s) => s.parsed !== null);
      const isRecognizedBank = senderInfo.supported || hasParsedSample;
      const bankBadge =
        senderInfo.label || (hasParsedSample ? 'Bank Format Detected' : null);
      return {
        thread: t,
        key: `${t.address}:${t.threadId}`,
        isRecognizedBank,
        bankBadge,
        previewSamples,
      };
    });
  }, [threads]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = q
      ? enrichedThreads.filter(
          (item) =>
            item.thread.address.toLowerCase().includes(q) ||
            item.thread.latestBody.toLowerCase().includes(q) ||
            (item.bankBadge && item.bankBadge.toLowerCase().includes(q))
        )
      : enrichedThreads;

    return [...base].sort((a, b) => {
      if (a.isRecognizedBank !== b.isRecognizedBank) {
        return a.isRecognizedBank ? -1 : 1;
      }
      return b.thread.latestDateMs - a.thread.latestDateMs;
    });
  }, [enrichedThreads, search]);

  const handleBindThread = useCallback(
    async (t: NativeSmsThread) => {
      if (!account) return;
      setBindingBusy(true);
      try {
        const minDateMs = computeMinDateMs(lookback, txnStats);
        bindAccountSmsThread({
          accountId: account.id,
          threadId: t.threadId,
          senderAddress: t.address,
          minDateMs,
        });
        await syncWatchedSmsSenders();
        await syncBoundSmsThreads(account.id);
        onBound();
        onClose();
      } catch (e: unknown) {
        setErrorMsg(getErrorMessage(e, 'Failed to bind SMS thread.'));
      } finally {
        setBindingBusy(false);
      }
    },
    [account, lookback, onBound, onClose, txnStats]
  );

  const boundAddressUpper = currentBinding?.sender_address.trim().toUpperCase() ?? null;

  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      maxHeightRatio={0.94}
      fillHeight
      sheetStyle={styles.sheet}>
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>Select SMS Thread</Text>
          {account ? (
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              Bind to {account.icon || '💳'} {account.name} ({account.currency})
            </Text>
          ) : null}
        </View>
        <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
          <Text style={styles.closeBtnText}>Close</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.lookbackWrap}>
        <Text style={styles.lookbackCaption}>
          {txnStats && txnStats.count > 0
            ? 'Pull messages from (existing entries auto-deduplicated):'
            : 'Pull messages from:'}
        </Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.lookbackRow}>
          {lookbackOptions.map((opt) => (
            <TouchableOpacity
              key={opt.key}
              style={[styles.lookbackChip, lookback === opt.key && styles.lookbackChipActive]}
              onPress={() => setLookback(opt.key)}>
              <Text
                style={[styles.lookbackText, lookback === opt.key && styles.lookbackTextActive]}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      <View style={styles.searchWrap}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search SMS sender or message preview..."
          placeholderTextColor="#ADB5BD"
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
        />
        {search.length > 0 ? (
          <TouchableOpacity style={styles.clearBtn} onPress={() => setSearch('')}>
            <Text style={styles.clearBtnText}>✕</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {Platform.OS !== 'android' ? (
        <View style={styles.centerBox}>
          <Text style={styles.emptyIcon}>📱</Text>
          <Text style={styles.emptyTitle}>Android Only Feature</Text>
          <Text style={styles.emptySub}>
            Reading bank SMS conversations directly from the device inbox requires Android.
          </Text>
        </View>
      ) : loading || bindingBusy ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color="#007AFF" />
          <Text style={styles.loadingText}>
            {bindingBusy ? 'Scanning bound SMS thread...' : 'Loading SMS conversations...'}
          </Text>
        </View>
      ) : errorMsg ? (
        <View style={styles.centerBox}>
          <Text style={styles.emptyIcon}>🔒</Text>
          <Text style={styles.emptyTitle}>SMS Access Needed</Text>
          <Text style={styles.emptySub}>{errorMsg}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={loadThreads}>
            <Text style={styles.retryBtnText}>Grant Permission & Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={filteredThreads}
          keyExtractor={(item) => item.key}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <SmsThreadCard
              item={item}
              accountName={account?.name || 'Account'}
              isBoundHere={
                boundAddressUpper !== null &&
                boundAddressUpper === item.thread.address.trim().toUpperCase()
              }
              isExpanded={expandedKey === item.key}
              onToggleExpand={() =>
                setExpandedKey((prev) => (prev === item.key ? null : item.key))
              }
              onBind={() => handleBindThread(item.thread)}
            />
          )}
          ListEmptyComponent={
            <View style={styles.centerBox}>
              <Text style={styles.emptyIcon}>💬</Text>
              <Text style={styles.emptyTitle}>No SMS threads found</Text>
              <Text style={styles.emptySub}>
                {search.trim()
                  ? `No conversations matched "${search}".`
                  : 'Your Android SMS inbox appears empty.'}
              </Text>
            </View>
          }
        />
      )}
    </KeyboardSheetModal>
  );
}

const styles = StyleSheet.create({
  sheet: {
    paddingTop: 16,
    paddingHorizontal: 16,
    paddingBottom: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  headerLeft: {
    flex: 1,
    marginRight: 10,
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: '#212529',
  },
  headerSubtitle: {
    fontSize: 13,
    color: '#6C757D',
    marginTop: 2,
  },
  closeBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: '#F1F3F5',
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  lookbackWrap: {
    marginBottom: 10,
  },
  lookbackCaption: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  lookbackRow: {
    gap: 8,
    paddingRight: 8,
  },
  lookbackChip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: '#F1F3F5',
  },
  lookbackChipActive: {
    backgroundColor: '#007AFF',
  },
  lookbackText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#495057',
  },
  lookbackTextActive: {
    color: '#FFFFFF',
  },
  searchWrap: {
    position: 'relative',
    justifyContent: 'center',
    marginBottom: 10,
  },
  searchInput: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingRight: 34,
    paddingVertical: 9,
    fontSize: 14,
    color: '#212529',
  },
  clearBtn: {
    position: 'absolute',
    right: 8,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#E9ECEF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#495057',
  },
  listContent: {
    paddingBottom: 24,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    gap: 8,
  },
  emptyIcon: {
    fontSize: 38,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
    textAlign: 'center',
  },
  emptySub: {
    fontSize: 13,
    color: '#6C757D',
    textAlign: 'center',
    lineHeight: 19,
  },
  loadingText: {
    fontSize: 13,
    color: '#6C757D',
    marginTop: 4,
  },
  retryBtn: {
    marginTop: 8,
    backgroundColor: '#007AFF',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
});
