import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  AppState,
  FlatList,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';

import { DateTimePickerModal } from '@/components/date-time-picker-modal';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import {
  approveRecurringOccurrence,
  getBaseCurrency,
  getCurrentDateString,
  listAccounts,
  listPendingApprovalRecurring,
  listTransactions,
  processAutoSubmitRecurring,
  shiftNextAndAlterSchedule,
  shiftNextAndKeepSchedule,
  skipRecurringOccurrence,
} from '@/db/repo';
import { Account, RecurringTransaction, Transaction } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import {
  convertToBaseCurrency,
  getCachedOrFallbackRates,
  getExchangeRates,
} from '@/services/exchange-rates';
import { formatMoney } from '@/utils/format';

type FeedShiftIntent =
  | { mode: 'alter' | 'keep'; rule: RecurringTransaction }
  | null;

export default function FeedScreen() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | undefined>(undefined);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<RecurringTransaction[]>([]);
  const [baseCurrency, setBaseCurrency] = useState('USD');
  const [fxRates, setFxRates] = useState<Record<string, number>>({});
  const [fxSource, setFxSource] = useState<'live' | 'cache' | 'fallback'>('cache');
  const [refreshing, setRefreshing] = useState(false);

  const [shiftChoiceRule, setShiftChoiceRule] = useState<RecurringTransaction | null>(null);
  const [shiftPickerIntent, setShiftPickerIntent] = useState<FeedShiftIntent>(null);

  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const loadData = useCallback(() => {
    try {
      processAutoSubmitRecurring();
      const pending = listPendingApprovalRecurring();
      setPendingApprovals(pending);

      const accs = listAccounts();
      setAccounts(accs);
      const txns = listTransactions(100, 0, selectedAccountId);
      setTransactions(txns);

      const base = getBaseCurrency();
      setBaseCurrency(base);
      const cached = getCachedOrFallbackRates(base);
      setFxRates(cached.rates);
      setFxSource(cached.source);

      const hasMultiCurrency = accs.some(
        (a) => a.currency.toUpperCase() !== base.toUpperCase()
      );
      if (hasMultiCurrency) {
        getExchangeRates(base).then((res) => {
          setFxRates(res.rates);
          setFxSource(res.source);
        });
      }
    } catch (e) {
      console.error('Error loading feed data:', e);
    }
  }, [selectedAccountId]);

  useFocusEffect(
    useCallback(() => {
      loadData();
      // Re-check time-gated recurring approvals every 20s while Feed is visible
      const intervalId = setInterval(() => {
        const autoCreated = processAutoSubmitRecurring();
        const dueNow = listPendingApprovalRecurring();
        if (autoCreated > 0) {
          loadData();
        } else {
          setPendingApprovals(dueNow);
        }
      }, 20000);

      return () => clearInterval(intervalId);
    }, [loadData])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        loadData();
      }
    });
    return () => sub.remove();
  }, [loadData]);

  const onRefresh = async () => {
    setRefreshing(true);
    loadData();
    const base = getBaseCurrency();
    const res = await getExchangeRates(base, true);
    setFxRates(res.rates);
    setFxSource(res.source);
    setRefreshing(false);
  };

  const hasMultiCurrency = useMemo(
    () => accounts.some((a) => a.currency.toUpperCase() !== baseCurrency.toUpperCase()),
    [accounts, baseCurrency]
  );

  const totalNetWorth = useMemo(
    () =>
      accounts.reduce(
        (acc, curr) =>
          acc + convertToBaseCurrency(curr.balance || 0, curr.currency, baseCurrency, fxRates),
        0
      ),
    [accounts, baseCurrency, fxRates]
  );

  const openNewTransaction = () => {
    if (selectedAccountId) {
      router.push({ pathname: '/add', params: { accountId: selectedAccountId } } as any);
    } else {
      router.push('/add' as any);
    }
  };

  const handleApprove = (rule: RecurringTransaction) => {
    try {
      approveRecurringOccurrence(rule.id);
      loadData();
    } catch (e: any) {
      Alert.alert('Approval Failed', e.message || 'Could not record transaction.');
    }
  };

  const handleSkip = (rule: RecurringTransaction) => {
    try {
      skipRecurringOccurrence(rule.id);
      loadData();
    } catch (e: any) {
      Alert.alert('Skip Failed', e.message || 'Could not skip occurrence.');
    }
  };

  const todayStr = getCurrentDateString();

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        {/* Top Section: Recurring Transactions Waiting for Approval Today (Hidden when empty) */}
        {pendingApprovals.length > 0 && (
          <View style={styles.approvalSection}>
            <View style={styles.approvalHeaderRow}>
              <Text style={styles.approvalSectionTitle}>
                Waiting for Approval ({pendingApprovals.length})
              </Text>
              <TouchableOpacity onPress={() => router.push('/recurring' as any)}>
                <Text style={styles.approvalManageLink}>All Recurring ›</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.approvalList}>
              {pendingApprovals.map((item) => {
                const isIncome = item.type === 'income';
                const isTransfer = item.type === 'transfer';
                const sign = isIncome ? '+' : isTransfer ? '⇄' : '-';
                const amountColor = isIncome ? '#2E7D32' : isTransfer ? '#1565C0' : '#D32F2F';
                const timeBadge = item.scheduled_time
                  ? `⏰ ${item.scheduled_time.slice(0, 5)}`
                  : 'All day';
                const dateLabel =
                  item.effective_next_date === todayStr
                    ? timeBadge
                    : `${item.effective_next_date} • ${timeBadge}`;

                return (
                  <View key={item.id} style={styles.approvalCard}>
                    <View style={styles.approvalTopRow}>
                      <View style={styles.approvalLeft}>
                        <View style={styles.approvalIconBox}>
                          <Text style={styles.txnIcon}>
                            {isTransfer ? '⇄' : item.category_icon || '↻'}
                          </Text>
                        </View>
                        <View style={styles.txnDetails}>
                          <Text style={styles.txnTitle} numberOfLines={1}>
                            {item.payee ||
                              (isTransfer && item.to_account_name
                                ? `Transfer to ${item.to_account_name}`
                                : item.category_name || 'Recurring Payment')}
                          </Text>
                          <Text style={styles.approvalMeta} numberOfLines={1}>
                            {item.account_name} • {dateLabel}
                          </Text>
                        </View>
                      </View>

                      <Text style={[styles.txnAmount, { color: amountColor }]}>
                        {sign} {item.currency} {formatMoney(item.amount)}
                      </Text>
                    </View>

                    <View style={styles.approvalActions}>
                      <TouchableOpacity
                        style={styles.approveBtn}
                        onPress={() => handleApprove(item)}>
                        <Text style={styles.approveBtnText}>✓ Approve</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.shiftBtn}
                        onPress={() => setShiftChoiceRule(item)}>
                        <Text style={styles.shiftBtnText}>Shift Date</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.skipBtn}
                        onPress={() => handleSkip(item)}>
                        <Text style={styles.skipBtnText}>Skip</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* Header / Net Worth Banner in Base Currency */}
        <View style={styles.header}>
          <View style={styles.headerTopRow}>
            <Text style={styles.headerSubtitle}>Net Worth ({baseCurrency})</Text>
            <View style={styles.headerRightTools}>
              {hasMultiCurrency && (
                <Text style={styles.fxCaption}>
                  {fxSource === 'fallback' ? 'Approx offline FX' : 'Converted FX'}
                </Text>
              )}
              <TouchableOpacity
                style={styles.recurringPill}
                onPress={() => router.push('/recurring' as any)}>
                <Text style={styles.recurringPillText}>↻ Recurring</Text>
              </TouchableOpacity>
            </View>
          </View>
          <Text style={styles.headerAmount}>
            {baseCurrency} {formatMoney(totalNetWorth)}
          </Text>
        </View>

        {/* Accounts Horizontal Scroll */}
        <View style={styles.accountsSection}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.accountsList}>
            <TouchableOpacity
              style={[
                styles.accountChip,
                selectedAccountId === undefined && styles.accountChipActive,
              ]}
              onPress={() => setSelectedAccountId(undefined)}>
              <Text
                style={[
                  styles.accountChipText,
                  selectedAccountId === undefined && styles.accountChipTextActive,
                ]}>
                All Accounts
              </Text>
            </TouchableOpacity>

            {accounts.map((a) => (
              <TouchableOpacity
                key={a.id}
                style={[
                  styles.accountChip,
                  selectedAccountId === a.id && styles.accountChipActive,
                ]}
                onPress={() => setSelectedAccountId(a.id)}
                onLongPress={() => router.push(`/account/${a.id}` as any)}>
                <Text style={styles.accountIcon}>{a.icon || '💳'}</Text>
                <View>
                  <Text
                    style={[
                      styles.accountChipText,
                      selectedAccountId === a.id && styles.accountChipTextActive,
                    ]}>
                    {a.name}
                  </Text>
                  <Text style={styles.accountChipBalance}>
                    {a.currency} {formatMoney(a.balance || 0)}
                  </Text>
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {/* Transactions List */}
        <View style={styles.transactionsSection}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>Recent Activity</Text>
            {selectedAccountId && (
              <TouchableOpacity
                onPress={() => router.push(`/account/${selectedAccountId}` as any)}>
                <Text style={styles.accountDetailLink}>Account details ›</Text>
              </TouchableOpacity>
            )}
          </View>

          <FlatList
            ref={magnetic.scrollRef}
            {...magnetic.scrollProps}
            data={transactions}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: magnetic.spacerHeight },
            ]}
            renderItem={({ item }) => {
              const isIncome = item.type === 'income';
              const isTransfer = item.type === 'transfer';
              const sign = isIncome ? '+' : isTransfer ? '⇄' : '-';
              const amountColor = isIncome ? '#2E7D32' : isTransfer ? '#1565C0' : '#D32F2F';

              return (
                <TouchableOpacity
                  activeOpacity={0.7}
                  style={styles.transactionCard}
                  onPress={() => router.push(`/transaction/${item.id}` as any)}>
                  <View style={styles.txnLeft}>
                    <View style={styles.iconContainer}>
                      <Text style={styles.txnIcon}>
                        {isTransfer ? '⇄' : item.category_icon || '📦'}
                      </Text>
                    </View>
                    <View style={styles.txnDetails}>
                      <Text style={styles.txnTitle} numberOfLines={1}>
                        {item.payee ||
                          (isTransfer && item.to_account_name
                            ? `Transfer to ${item.to_account_name}`
                            : item.category_name || 'Transaction')}
                      </Text>
                      <View style={styles.txnSubRow}>
                        <Text style={styles.txnCategory} numberOfLines={1}>
                          {item.category_name || item.type}
                        </Text>
                        <Text style={styles.txnDot}>•</Text>
                        <Text style={styles.txnAccount} numberOfLines={1}>
                          {item.account_name}
                        </Text>
                        {item.time && (
                          <>
                            <Text style={styles.txnDot}>•</Text>
                            <Text style={styles.txnTime}>{item.time.slice(0, 5)}</Text>
                          </>
                        )}
                      </View>
                    </View>
                  </View>

                  <View style={styles.txnRight}>
                    <Text style={[styles.txnAmount, { color: amountColor }]}>
                      {sign} {item.currency} {formatMoney(Number(item.amount))}
                    </Text>
                    <Text style={styles.txnChevron}>›</Text>
                  </View>
                </TouchableOpacity>
              );
            }}
            ListEmptyComponent={
              <View style={styles.emptyContainer}>
                <Text style={styles.emptyIcon}>📝</Text>
                <Text style={styles.emptyTitle}>No transactions recorded</Text>
                <Text style={styles.emptySubtitle}>
                  Tap + in the bottom-right corner to add a transaction.
                </Text>
              </View>
            }
          />
        </View>

        {/* Right-Thumb Floating Action Button */}
        <TouchableOpacity
          activeOpacity={0.85}
          style={styles.fab}
          accessibilityLabel="New Transaction"
          accessibilityRole="button"
          onPress={openNewTransaction}>
          <Text style={styles.fabIcon}>+</Text>
        </TouchableOpacity>
      </View>

      {/* Quick Shift Mode Chooser Sheet from Feed */}
      <KeyboardSheetModal
        visible={shiftChoiceRule !== null}
        onClose={() => setShiftChoiceRule(null)}>
        {shiftChoiceRule && (
          <View style={styles.shiftModalWrap}>
            <Text style={styles.shiftModalTitle}>
              Shift "{shiftChoiceRule.payee || shiftChoiceRule.category_name || 'Recurring'}"
            </Text>

            <TouchableOpacity
              style={styles.shiftOptionAlter}
              onPress={() => {
                const rule = shiftChoiceRule;
                setShiftChoiceRule(null);
                setShiftPickerIntent({ mode: 'alter', rule });
              }}>
              <Text style={styles.shiftOptionAlterTitle}>
                Shift next payment to & alter schedule
              </Text>
              <Text style={styles.shiftOptionSub}>
                Ends previous schedule and starts new schedule from selected date
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.shiftOptionKeep}
              onPress={() => {
                const rule = shiftChoiceRule;
                setShiftChoiceRule(null);
                setShiftPickerIntent({ mode: 'keep', rule });
              }}>
              <Text style={styles.shiftOptionKeepTitle}>
                Shift next payment & keep schedule
              </Text>
              <Text style={styles.shiftOptionSub}>
                Moves only this single payment; subsequent payments keep current cadence
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.shiftCancelBtn}
              onPress={() => setShiftChoiceRule(null)}>
              <Text style={styles.shiftCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        )}
      </KeyboardSheetModal>

      <DateTimePickerModal
        visible={shiftPickerIntent !== null}
        date={shiftPickerIntent?.rule.effective_next_date || todayStr}
        mode="date"
        futurePresets
        title={
          shiftPickerIntent?.mode === 'alter'
            ? 'Shift Next Payment & Alter Schedule'
            : 'Shift Next Payment & Keep Schedule'
        }
        onConfirm={(val) => {
          const current = shiftPickerIntent;
          setShiftPickerIntent(null);
          if (!current) return;
          try {
            if (current.mode === 'alter') {
              shiftNextAndAlterSchedule(current.rule.id, val.date);
            } else {
              shiftNextAndKeepSchedule(current.rule.id, val.date);
            }
            loadData();
          } catch (e: any) {
            Alert.alert('Shift Failed', e.message || 'Could not shift recurring schedule.');
          }
        }}
        onClose={() => setShiftPickerIntent(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  container: {
    flex: 1,
  },
  approvalSection: {
    marginHorizontal: 20,
    marginTop: 12,
    backgroundColor: '#FFF9EB',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FFE082',
  },
  approvalHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  approvalSectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B26A00',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  approvalManageLink: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  approvalList: {
    gap: 8,
  },
  approvalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: '#F1E4C3',
    gap: 9,
  },
  approvalTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  approvalLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  approvalIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#FFF3E0',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  approvalMeta: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  approvalActions: {
    flexDirection: 'row',
    gap: 8,
  },
  approveBtn: {
    flex: 2,
    backgroundColor: '#2E7D32',
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  approveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  shiftBtn: {
    flex: 1.4,
    backgroundColor: '#E7F1FF',
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  shiftBtnText: {
    color: '#0056B3',
    fontWeight: '700',
    fontSize: 12,
  },
  skipBtn: {
    flex: 1,
    backgroundColor: '#F1F3F5',
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  skipBtnText: {
    color: '#495057',
    fontWeight: '600',
    fontSize: 12,
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 10,
  },
  headerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  headerRightTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerSubtitle: {
    fontSize: 13,
    color: '#6C757D',
    textTransform: 'uppercase',
    fontWeight: '600',
    letterSpacing: 0.5,
  },
  fxCaption: {
    fontSize: 11,
    color: '#868E96',
    fontWeight: '500',
  },
  recurringPill: {
    backgroundColor: '#E7F1FF',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  recurringPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  headerAmount: {
    fontSize: 32,
    fontWeight: '700',
    color: '#212529',
    marginTop: 4,
  },
  accountsSection: {
    paddingVertical: 10,
  },
  accountsList: {
    paddingHorizontal: 20,
    gap: 10,
  },
  accountChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  accountChipActive: {
    backgroundColor: '#212529',
    borderColor: '#212529',
  },
  accountIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  accountChipText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#495057',
  },
  accountChipTextActive: {
    color: '#FFFFFF',
  },
  accountChipBalance: {
    fontSize: 11,
    color: '#868E96',
  },
  transactionsSection: {
    flex: 1,
    paddingHorizontal: 20,
    marginTop: 8,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#212529',
  },
  accountDetailLink: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
  },
  listContent: {
    gap: 10,
  },
  transactionCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#F1F3F5',
  },
  txnLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#F8F9FA',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  txnIcon: {
    fontSize: 20,
  },
  txnDetails: {
    flex: 1,
  },
  txnTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#212529',
  },
  txnSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 3,
  },
  txnCategory: {
    fontSize: 12,
    color: '#6C757D',
    flexShrink: 1,
  },
  txnDot: {
    marginHorizontal: 4,
    fontSize: 10,
    color: '#ADB5BD',
  },
  txnAccount: {
    fontSize: 12,
    color: '#6C757D',
    flexShrink: 1,
  },
  txnTime: {
    fontSize: 12,
    color: '#ADB5BD',
  },
  txnRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  txnAmount: {
    fontSize: 15,
    fontWeight: '700',
  },
  txnChevron: {
    fontSize: 20,
    color: '#CED4DA',
    fontWeight: '600',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 60,
    paddingHorizontal: 20,
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: '#495057',
  },
  emptySubtitle: {
    fontSize: 14,
    color: '#868E96',
    marginTop: 4,
    textAlign: 'center',
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: Platform.OS === 'web' ? 88 : 22,
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#007AFF',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#007AFF',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  fabIcon: {
    color: '#FFFFFF',
    fontSize: 32,
    fontWeight: '400',
    lineHeight: 34,
  },
  shiftModalWrap: {
    gap: 10,
  },
  shiftModalTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 4,
  },
  shiftOptionAlter: {
    backgroundColor: '#E7F1FF',
    borderWidth: 1,
    borderColor: '#007AFF',
    borderRadius: 14,
    padding: 13,
  },
  shiftOptionAlterTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0056B3',
  },
  shiftOptionKeep: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#CED4DA',
    borderRadius: 14,
    padding: 13,
  },
  shiftOptionKeepTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#212529',
  },
  shiftOptionSub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 3,
  },
  shiftCancelBtn: {
    backgroundColor: '#E9ECEF',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  shiftCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#495057',
  },
});
