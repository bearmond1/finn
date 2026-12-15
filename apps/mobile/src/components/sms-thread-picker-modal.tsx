import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import { formatMoney } from '@/utils/format';
import { NativeSmsThread } from '../../modules/finn-sms';
import { KeyboardSheetModal } from './keyboard-sheet-modal';

type LookbackPreset = 'since_last' | 'now' | 'today' | '7d' | '30d' | 'all';

const BASE_LOOKBACK_OPTIONS: Array<{ key: LookbackPreset; label: string }> = [
  { key: '7d', label: 'Last 7 days' },
  { key: 'today', label: 'Today' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'all', label: 'All SMS' },
  { key: 'now', label: 'From now' },
];

function computeMinDateMs(
  preset: LookbackPreset,
  stats: AccountTransactionStats | null
): number {
  const now = new Date();
  if (preset === 'since_last' && stats?.latestTimestampUnix) {
    return stats.latestTimestampUnix * 1000;
  }
  if (preset === 'now') return now.getTime();
  if (preset === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return start.getTime();
  }
  if (preset === '7d') return now.getTime() - 7 * 24 * 60 * 60 * 1000;
  if (preset === '30d') return now.getTime() - 30 * 24 * 60 * 60 * 1000;
  return 0;
}

function formatInboxTimestamp(epochMs: number): string {
  if (!epochMs) return '';
  const d = new Date(epochMs);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (sameDay) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(-2)}`;
}

function getAvatarLabel(address: string): { text: string; bg: string; fg: string } {
  const bank = detectBankSender(address);
  if (bank.bank === 'tbc') {
    return { text: 'TBC', bg: '#E3F2FD', fg: '#0277BD' };
  }
  if (bank.bank === 'credo') {
    return { text: 'CB', bg: '#FBE9E7', fg: '#D84315' };
  }
  const letters = address.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return {
    text: letters.slice(0, 2) || '💬',
    bg: '#F1F3F5',
    fg: '#495057',
  };
}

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

  const loadThreads = useCallback(async () => {
    if (!isAndroidSmsSupported()) {
      setErrorMsg('SMS inbox reading is available on Android devices.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await fetchDeviceSmsThreads(3500);
      setThreads(list);
    } catch (e: any) {
      setErrorMsg(e.message || 'Could not read SMS threads. Please allow SMS permission.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (visible && account) {
      setSearch('');
      setExpandedKey(null);
      const stats = getAccountTransactionStats(account.id);
      setTxnStats(stats);
      // Layer 1: Smart default cutoff when account already has recorded transactions
      setLookback(stats.count > 0 && stats.latestTimestampUnix ? 'since_last' : '7d');
      loadThreads();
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

  const enrichedThreads = useMemo(() => {
    return threads.map((t) => {
      const senderInfo = detectBankSender(t.address);
      const parsedSamples = (t.sampleBodies || [])
        .map((b) => parseBankSms(t.address, b, true))
        .filter((p) => p !== null);
      const isRecognizedBank = senderInfo.supported || parsedSamples.length > 0;
      const bankBadge =
        senderInfo.label || (parsedSamples.length > 0 ? 'Bank Format Detected' : null);
      return {
        thread: t,
        key: `${t.address}:${t.threadId}`,
        isRecognizedBank,
        bankBadge,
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

    // Sort recognized bank threads to top while keeping inbox recency within each group
    return [...base].sort((a, b) => {
      if (a.isRecognizedBank !== b.isRecognizedBank) {
        return a.isRecognizedBank ? -1 : 1;
      }
      return b.thread.latestDateMs - a.thread.latestDateMs;
    });
  }, [enrichedThreads, search]);

  const handleBindThread = async (t: NativeSmsThread) => {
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
    } catch (e: any) {
      setErrorMsg(e.message || 'Failed to bind SMS thread.');
    } finally {
      setBindingBusy(false);
    }
  };

  return (
    <KeyboardSheetModal
      visible={visible}
      onClose={onClose}
      maxHeightRatio={0.94}
      fillHeight
      sheetStyle={styles.sheet}>
      {/* Inbox Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>Select SMS Thread</Text>
          {account && (
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              Bind to {account.icon || '💳'} {account.name} ({account.currency})
            </Text>
          )}
        </View>
        <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
          <Text style={styles.closeBtnText}>Close</Text>
        </TouchableOpacity>
      </View>

      {/* Import Window Filter */}
      <View style={styles.lookbackWrap}>
        <Text style={styles.lookbackCaption}>
          {txnStats && txnStats.count > 0
            ? `Pull messages from (existing entries auto-deduplicated):`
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
                style={[
                  styles.lookbackText,
                  lookback === opt.key && styles.lookbackTextActive,
                ]}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {/* Search Bar */}
      <View style={styles.searchWrap}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search SMS sender or message preview..."
          placeholderTextColor="#ADB5BD"
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
        />
        {search.length > 0 && (
          <TouchableOpacity style={styles.clearBtn} onPress={() => setSearch('')}>
            <Text style={styles.clearBtnText}>✕</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Body */}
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
          renderItem={({ item }) => {
            const { thread, key, bankBadge } = item;
            const avatar = getAvatarLabel(thread.address);
            const isBoundHere =
              Boolean(currentBinding) &&
              currentBinding!.sender_address.trim().toUpperCase() ===
                thread.address.trim().toUpperCase();
            const isExpanded = expandedKey === key;

            return (
              <View style={[styles.threadCard, isBoundHere && styles.threadCardBound]}>
                <TouchableOpacity
                  activeOpacity={0.75}
                  style={styles.threadMainRow}
                  onPress={() => setExpandedKey(isExpanded ? null : key)}>
                  {/* Sender Avatar */}
                  <View style={[styles.avatar, { backgroundColor: avatar.bg }]}>
                    <Text style={[styles.avatarText, { color: avatar.fg }]}>{avatar.text}</Text>
                  </View>

                  {/* Conversation Snippet */}
                  <View style={styles.threadBodyCol}>
                    <View style={styles.threadTitleRow}>
                      <Text style={styles.senderName} numberOfLines={1}>
                        {thread.address}
                      </Text>
                      <Text style={styles.timeText}>
                        {formatInboxTimestamp(thread.latestDateMs)}
                      </Text>
                    </View>

                    <View style={styles.badgesRow}>
                      {bankBadge && (
                        <View style={styles.bankBadge}>
                          <Text style={styles.bankBadgeText}>✓ {bankBadge}</Text>
                        </View>
                      )}
                      {isBoundHere && (
                        <View style={styles.boundBadge}>
                          <Text style={styles.boundBadgeText}>Current</Text>
                        </View>
                      )}
                      <Text style={styles.msgCountText}>{thread.messageCount} msgs</Text>
                    </View>

                    <Text style={styles.snippetText} numberOfLines={2}>
                      {thread.latestBody.replace(/\s+/g, ' ').trim()}
                    </Text>
                  </View>

                  {/* 1-Tap Bind Action */}
                  <TouchableOpacity
                    style={[styles.bindPill, isBoundHere && styles.bindPillActive]}
                    onPress={() => handleBindThread(thread)}>
                    <Text
                      style={[
                        styles.bindPillText,
                        isBoundHere && styles.bindPillTextActive,
                      ]}>
                      {isBoundHere ? 'Rescan' : 'Bind'}
                    </Text>
                  </TouchableOpacity>
                </TouchableOpacity>

                {/* Expandable SMS-App Chat Bubble Preview */}
                {isExpanded && (
                  <View style={styles.previewPane}>
                    <Text style={styles.previewHeader}>Recent SMS in this thread</Text>
                    {(thread.sampleBodies || []).slice(0, 3).map((body, idx) => {
                      const parsed = parseBankSms(thread.address, body, true);
                      return (
                        <View key={`${key}-msg-${idx}`} style={styles.smsBubbleWrap}>
                          <View style={styles.smsBubble}>
                            <Text style={styles.smsBubbleText}>{body.trim()}</Text>
                          </View>
                          {parsed && (
                            <Text style={styles.parsedChip}>
                              ✓ Extracted:{' '}
                              {parsed.kind === 'reversal'
                                ? 'Reversal (ignored)'
                                : `${parsed.direction === 'inflow' ? '+' : '-'}${formatMoney(parsed.amount)} ${parsed.currency}${parsed.merchant ? ` • ${parsed.merchant}` : ''}${parsed.remainingBalance !== null ? ` • Bal: ${formatMoney(parsed.remainingBalance)}` : ''}`}
                            </Text>
                          )}
                        </View>
                      );
                    })}

                    <TouchableOpacity
                      style={styles.confirmBindBtn}
                      onPress={() => handleBindThread(thread)}>
                      <Text style={styles.confirmBindBtnText}>
                        Bind "{thread.address}" to {account?.name || 'Account'}
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            );
          }}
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
    gap: 10,
  },
  headerLeft: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#212529',
  },
  headerSubtitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
    marginTop: 2,
  },
  closeBtn: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  lookbackWrap: {
    marginBottom: 10,
    gap: 5,
  },
  lookbackCaption: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
  },
  lookbackRow: {
    gap: 6,
  },
  lookbackChip: {
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 14,
    backgroundColor: '#F1F3F5',
  },
  lookbackChipActive: {
    backgroundColor: '#212529',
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
    paddingVertical: 10,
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
    gap: 8,
    paddingBottom: 20,
  },
  threadCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    overflow: 'hidden',
  },
  threadCardBound: {
    borderColor: '#007AFF',
    backgroundColor: '#F8FBFF',
  },
  threadMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 11,
  },
  avatar: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 14,
    fontWeight: '800',
  },
  threadBodyCol: {
    flex: 1,
    gap: 3,
  },
  threadTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  senderName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
    flex: 1,
  },
  timeText: {
    fontSize: 11,
    color: '#868E96',
    fontWeight: '500',
  },
  badgesRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  bankBadge: {
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  bankBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#2E7D32',
  },
  boundBadge: {
    backgroundColor: '#E7F1FF',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  boundBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#007AFF',
  },
  msgCountText: {
    fontSize: 11,
    color: '#868E96',
  },
  snippetText: {
    fontSize: 13,
    color: '#495057',
    lineHeight: 18,
  },
  bindPill: {
    backgroundColor: '#007AFF',
    paddingVertical: 8,
    paddingHorizontal: 13,
    borderRadius: 14,
  },
  bindPillActive: {
    backgroundColor: '#E7F1FF',
  },
  bindPillText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  bindPillTextActive: {
    color: '#007AFF',
  },
  previewPane: {
    backgroundColor: '#F1F3F5',
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: '#E9ECEF',
    gap: 8,
  },
  previewHeader: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
  },
  smsBubbleWrap: {
    gap: 4,
  },
  smsBubble: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderTopLeftRadius: 4,
    padding: 10,
    borderWidth: 1,
    borderColor: '#DEE2E6',
  },
  smsBubbleText: {
    fontSize: 12,
    color: '#212529',
    lineHeight: 17,
  },
  parsedChip: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2E7D32',
    marginLeft: 4,
  },
  confirmBindBtn: {
    backgroundColor: '#007AFF',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  confirmBindBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 48,
    gap: 8,
  },
  emptyIcon: {
    fontSize: 40,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#212529',
  },
  emptySub: {
    fontSize: 13,
    color: '#6C757D',
    textAlign: 'center',
    lineHeight: 19,
  },
  loadingText: {
    fontSize: 14,
    color: '#495057',
    marginTop: 8,
    fontWeight: '500',
  },
  retryBtn: {
    marginTop: 10,
    backgroundColor: '#007AFF',
    paddingVertical: 11,
    paddingHorizontal: 18,
    borderRadius: 12,
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
});
