import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

import { CategoryTreeModal } from '@/components/category-tree-modal';
import { DateTimePickerModal } from '@/components/date-time-picker-modal';
import { ExpensePieChartCard, ExpensePieSlice } from '@/components/expense-pie-chart';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { SmsThreadPickerModal } from '@/components/sms-thread-picker-modal';
import {
  acceptSmsSuggestion,
  applyOneTapBalanceAdjustment,
  approveRecurringOccurrence,
  dismissAccountBalanceWarning,
  dismissAllPendingSmsSuggestions,
  dismissSmsSuggestion,
  ExpenseCategoryRow,
  getAccountSmsBinding,
  getBaseCurrency,
  getCurrentDateString,
  linkSmsSuggestionToExisting,
  listAccountBalanceWarnings,
  listAccounts,
  listCategories,
  listExpensesLastNDays,
  listPendingApprovalRecurring,
  listPendingSmsSuggestions,
  listSmsBindings,
  listTransactions,
  processAutoSubmitRecurring,
  shiftNextAndAlterSchedule,
  shiftNextAndKeepSchedule,
  skipRecurringOccurrence,
  updateSmsSuggestionCategory,
} from '@/db/repo';
import {
  Account,
  AccountBalanceWarning,
  Category,
  RecurringTransaction,
  SmsSuggestion,
  Transaction,
} from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import {
  convertToBaseCurrency,
  getCachedOrFallbackRates,
  getExchangeRates,
} from '@/services/exchange-rates';
import { isAndroidSmsSupported, syncBoundSmsThreads } from '@/services/sms-sync';
import { formatMoney } from '@/utils/format';

type FeedShiftIntent = { mode: 'alter' | 'keep'; rule: RecurringTransaction } | null;

const INITIAL_RECENT_LIMIT = 10;
const LOAD_MORE_STEP = 20;
const PIE_PALETTE = [
  '#FF6B6B',
  '#4DABF7',
  '#FFA94D',
  '#51CF66',
  '#9775FA',
  '#20C997',
  '#F06595',
  '#FAB005',
];

export default function FeedScreen() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | undefined>(undefined);
  const [txnLimit, setTxnLimit] = useState(INITIAL_RECENT_LIMIT);
  const txnLimitRef = useRef(INITIAL_RECENT_LIMIT);
  txnLimitRef.current = txnLimit;
  const [hasMoreTxns, setHasMoreTxns] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [rawExpenses30d, setRawExpenses30d] = useState<ExpenseCategoryRow[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<RecurringTransaction[]>([]);

  const [smsBindingsCount, setSmsBindingsCount] = useState(0);
  const [smsSuggestions, setSmsSuggestions] = useState<SmsSuggestion[]>([]);
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);
  const [balanceWarnings, setBalanceWarnings] = useState<AccountBalanceWarning[]>([]);
  const [editingSuggestionCat, setEditingSuggestionCat] = useState<SmsSuggestion | null>(null);
  const [accountChooserVisible, setAccountChooserVisible] = useState(false);
  const [bindTargetAccount, setBindTargetAccount] = useState<Account | null>(null);

  const [baseCurrency, setBaseCurrency] = useState('USD');
  const [fxRates, setFxRates] = useState<Record<string, number>>({});
  const [fxSource, setFxSource] = useState<'live' | 'cache' | 'fallback'>('cache');
  const [refreshing, setRefreshing] = useState(false);

  const [shiftChoiceRule, setShiftChoiceRule] = useState<RecurringTransaction | null>(null);
  const [shiftPickerIntent, setShiftPickerIntent] = useState<FeedShiftIntent>(null);

  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const refreshLocalState = useCallback(() => {
    try {
      processAutoSubmitRecurring();
      setPendingApprovals(listPendingApprovalRecurring());

      const accs = listAccounts();
      setAccounts(accs);
      setCategories(listCategories(false));
      const limit = txnLimitRef.current;
      const fetchedTxns = listTransactions(limit + 1, 0, selectedAccountId);
      setHasMoreTxns(fetchedTxns.length > limit);
      setTransactions(fetchedTxns.slice(0, limit));
      setRawExpenses30d(listExpensesLastNDays(30, selectedAccountId));

      const bindings = listSmsBindings();
      setSmsBindingsCount(bindings.length);
      setSmsSuggestions(listPendingSmsSuggestions(selectedAccountId));
      setBalanceWarnings(listAccountBalanceWarnings(selectedAccountId));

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

  useEffect(() => {
    try {
      const fetchedTxns = listTransactions(txnLimit + 1, 0, selectedAccountId);
      setHasMoreTxns(fetchedTxns.length > txnLimit);
      setTransactions(fetchedTxns.slice(0, txnLimit));
    } catch (e) {
      console.error('Error paginating transactions:', e);
    }
  }, [txnLimit, selectedAccountId]);

  const syncSmsAndReload = useCallback(async () => {
    refreshLocalState();
    if (isAndroidSmsSupported()) {
      await syncBoundSmsThreads(selectedAccountId);
      refreshLocalState();
    }
  }, [refreshLocalState, selectedAccountId]);

  useFocusEffect(
    useCallback(() => {
      syncSmsAndReload();
      const intervalId = setInterval(() => {
        const autoCreated = processAutoSubmitRecurring();
        const dueNow = listPendingApprovalRecurring();
        if (autoCreated > 0) {
          refreshLocalState();
        } else {
          setPendingApprovals(dueNow);
        }
      }, 20000);

      return () => clearInterval(intervalId);
    }, [refreshLocalState, syncSmsAndReload])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        syncSmsAndReload();
      }
    });
    return () => sub.remove();
  }, [syncSmsAndReload]);

  const onRefresh = async () => {
    setRefreshing(true);
    await syncSmsAndReload();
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

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) || null,
    [accounts, selectedAccountId]
  );

  const pieChartData = useMemo(() => {
    const displayCurrency = selectedAccount ? selectedAccount.currency : baseCurrency;
    const grouped = new Map<
      string,
      { key: string; name: string; icon: string; color: string | null; amount: number }
    >();

    for (const row of rawExpenses30d) {
      const converted =
        row.currency.toUpperCase() === displayCurrency.toUpperCase()
          ? row.amount
          : convertToBaseCurrency(row.amount, row.currency, displayCurrency, fxRates);
      if (!Number.isFinite(converted) || converted <= 0) continue;
      const key = row.category_id || `name:${row.category_name.toLowerCase()}`;
      const existing = grouped.get(key);
      if (existing) {
        existing.amount += converted;
      } else {
        grouped.set(key, {
          key,
          name: row.category_name,
          icon: row.category_icon || '📦',
          color: row.category_color,
          amount: converted,
        });
      }
    }

    const sorted = Array.from(grouped.values()).sort((a, b) => b.amount - a.amount);
    const total = sorted.reduce((sum, item) => sum + item.amount, 0);
    if (total <= 0) {
      return { slices: [] as ExpensePieSlice[], total: 0, currency: displayCurrency };
    }

    const MAX_SLICES = 6;
    const top = sorted.slice(0, MAX_SLICES);
    const rest = sorted.slice(MAX_SLICES);
    if (rest.length > 0) {
      const otherAmt = rest.reduce((sum, item) => sum + item.amount, 0);
      top.push({
        key: '__other_tail__',
        name: `Other (${rest.length})`,
        icon: '📦',
        color: '#ADB5BD',
        amount: otherAmt,
      });
    }

    const usedColors = new Set<string>();
    let paletteIdx = 0;
    const slices: ExpensePieSlice[] = top.map((item) => {
      let color = item.color && /^#[0-9A-Fa-f]{6}$/.test(item.color) ? item.color : null;
      if (!color || usedColors.has(color.toUpperCase())) {
        while (
          paletteIdx < PIE_PALETTE.length &&
          usedColors.has(PIE_PALETTE[paletteIdx].toUpperCase())
        ) {
          paletteIdx += 1;
        }
        color = PIE_PALETTE[paletteIdx % PIE_PALETTE.length];
        paletteIdx += 1;
      }
      usedColors.add(color.toUpperCase());
      return {
        key: item.key,
        name: item.name,
        icon: item.icon,
        color,
        amount: Math.round(item.amount * 100) / 100,
        percent: (item.amount / total) * 100,
      };
    });

    return {
      slices,
      total: Math.round(total * 100) / 100,
      currency: displayCurrency,
    };
  }, [rawExpenses30d, selectedAccount, baseCurrency, fxRates]);

  const openNewTransaction = () => {
    if (selectedAccountId) {
      router.push({ pathname: '/add', params: { accountId: selectedAccountId } } as any);
    } else {
      router.push('/add' as any);
    }
  };

  const handleApproveRecurring = (rule: RecurringTransaction) => {
    try {
      approveRecurringOccurrence(rule.id);
      refreshLocalState();
    } catch (e: any) {
      Alert.alert('Approval Failed', e.message || 'Could not record transaction.');
    }
  };

  const handleSkipRecurring = (rule: RecurringTransaction) => {
    try {
      skipRecurringOccurrence(rule.id);
      refreshLocalState();
    } catch (e: any) {
      Alert.alert('Skip Failed', e.message || 'Could not skip occurrence.');
    }
  };

  const handleAcceptSms = (item: SmsSuggestion) => {
    try {
      acceptSmsSuggestion(item.id);
      refreshLocalState();
    } catch (e: any) {
      Alert.alert('Could Not Add', e.message || 'Failed to record suggested transaction.');
    }
  };

  const handleDismissSms = (item: SmsSuggestion) => {
    dismissSmsSuggestion(item.id);
    refreshLocalState();
  };

  const handleLinkDuplicateSms = (item: SmsSuggestion) => {
    linkSmsSuggestionToExisting(item.id);
    refreshLocalState();
  };

  const handleOpenBindFlow = () => {
    if (selectedAccountId) {
      const target = accounts.find((a) => a.id === selectedAccountId) || null;
      if (target) {
        setBindTargetAccount(target);
        return;
      }
    }
    if (accounts.length === 1) {
      setBindTargetAccount(accounts[0]);
      return;
    }
    setAccountChooserVisible(true);
  };

  const visibleSuggestions = useMemo(
    () => (showAllSuggestions ? smsSuggestions : smsSuggestions.slice(0, 3)),
    [showAllSuggestions, smsSuggestions]
  );

  const todayStr = getCurrentDateString();

  const renderFeedTopBlocks = () => (
    <View style={styles.topBlocksWrap}>
      {/* 1. Recurring Transactions Waiting for Approval Today (Hidden when empty) */}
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
                      onPress={() => handleApproveRecurring(item)}>
                      <Text style={styles.approveBtnText}>✓ Approve</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.shiftBtn}
                      onPress={() => setShiftChoiceRule(item)}>
                      <Text style={styles.shiftBtnText}>Shift Date</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.skipBtn}
                      onPress={() => handleSkipRecurring(item)}>
                      <Text style={styles.skipBtnText}>Skip</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      )}

      {/* 2. SMS Balance Mismatch Warnings with 1-Tap Adjustment */}
      {balanceWarnings.map((w) => (
        <View key={`warn-${w.account_id}`} style={styles.balanceWarnCard}>
          <View style={styles.balanceWarnTop}>
            <Text style={styles.balanceWarnText}>
              ⚠️ {w.account_name}: SMS balance ({w.currency} {formatMoney(w.sms_balance)}) differs
              by {w.diff > 0 ? '+' : ''}
              {formatMoney(w.diff)} {w.currency}
              {w.pending_delta && Math.abs(w.pending_delta) >= 0.01 ? ' (after pending SMS)' : ''}
            </Text>
            <TouchableOpacity
              onPress={() => {
                dismissAccountBalanceWarning(w.account_id);
                refreshLocalState();
              }}
              hitSlop={8}>
              <Text style={styles.balanceWarnDismiss}>✕</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            style={styles.balanceWarnAdjustBtn}
            onPress={() => {
              applyOneTapBalanceAdjustment(w.account_id);
              refreshLocalState();
            }}>
            <Text style={styles.balanceWarnAdjustText}>
              Create {w.diff > 0 ? '+' : '-'}
              {formatMoney(Math.abs(w.diff))} {w.currency} Adjustment
            </Text>
          </TouchableOpacity>
        </View>
      ))}

      {/* 3. Suggested Transactions Block (Pulled from Bound SMS Threads) */}
      {smsSuggestions.length > 0 ? (
        <View style={styles.smsSection}>
          <View style={styles.smsHeaderRow}>
            <Text style={styles.smsSectionTitle}>
              💬 Suggested from SMS ({smsSuggestions.length})
            </Text>
            <View style={styles.smsHeaderActions}>
              <TouchableOpacity onPress={() => syncSmsAndReload()}>
                <Text style={styles.smsActionLink}>↻ Scan</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => {
                  Alert.alert(
                    'Dismiss All Suggestions',
                    `Dismiss ${smsSuggestions.length} suggested SMS transaction(s)?`,
                    [
                      { text: 'Cancel', style: 'cancel' },
                      {
                        text: 'Dismiss All',
                        style: 'destructive',
                        onPress: () => {
                          dismissAllPendingSmsSuggestions(selectedAccountId);
                          refreshLocalState();
                        },
                      },
                    ]
                  );
                }}>
                <Text style={styles.smsDismissAllLink}>Dismiss all</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.smsList}>
            {visibleSuggestions.map((s) => {
              const isIncome = s.type === 'income';
              const sign = isIncome ? '+' : '-';
              const amountColor = isIncome ? '#2E7D32' : '#D32F2F';

              return (
                <View key={s.id} style={styles.smsCard}>
                  <View style={styles.smsCardTop}>
                    <View style={styles.smsCardLeft}>
                      <TouchableOpacity
                        style={styles.smsCatIconBox}
                        onPress={() => setEditingSuggestionCat(s)}>
                        <Text style={styles.txnIcon}>{s.category_icon || '📦'}</Text>
                      </TouchableOpacity>
                      <View style={styles.txnDetails}>
                        <Text style={styles.txnTitle} numberOfLines={1}>
                          {s.merchant ||
                            (isIncome ? 'Incoming Bank Transfer' : 'Bank Transfer / Debit')}
                        </Text>
                        <Text style={styles.smsMeta} numberOfLines={1}>
                          {s.account_name} • {s.date} {s.time.slice(0, 5)}
                        </Text>
                        {s.note && (
                          <Text style={styles.smsFxNote} numberOfLines={1}>
                            {s.note}
                          </Text>
                        )}
                        {s.latitude != null && s.longitude != null && (
                          <TouchableOpacity
                            onPress={() =>
                              router.push({
                                pathname: '/map',
                                params: {
                                  lat: String(s.latitude),
                                  lon: String(s.longitude),
                                },
                              } as any)
                            }>
                            <Text style={styles.smsLocationLink} numberOfLines={1}>
                              📍{' '}
                              {s.location_name ||
                                `${Number(s.latitude).toFixed(4)}, ${Number(s.longitude).toFixed(4)}`}
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>

                    <Text style={[styles.txnAmount, { color: amountColor }]}>
                      {sign} {s.currency} {formatMoney(s.amount)}
                    </Text>
                  </View>

                  {s.duplicate_of_txn_id && (
                    <View style={styles.dupWarnBanner}>
                      <Text style={styles.dupWarnText} numberOfLines={2}>
                        ⚠️ Possible duplicate of existing {s.currency}{' '}
                        {formatMoney(Number(s.duplicate_txn_amount || s.amount))} entry
                        {s.duplicate_txn_date ? ` (${s.duplicate_txn_date}` : ''}
                        {s.duplicate_txn_time ? ` ${s.duplicate_txn_time.slice(0, 5)}` : ''}
                        {s.duplicate_txn_date ? ')' : ''}
                        {s.duplicate_txn_payee ? ` • ${s.duplicate_txn_payee}` : ''}
                      </Text>
                      <TouchableOpacity
                        style={styles.dupLinkBtn}
                        onPress={() => handleLinkDuplicateSms(s)}>
                        <Text style={styles.dupLinkBtnText}>Link & Skip</Text>
                      </TouchableOpacity>
                    </View>
                  )}

                  <View style={styles.smsCardActions}>
                    <TouchableOpacity
                      style={styles.smsCatChip}
                      onPress={() => setEditingSuggestionCat(s)}>
                      <Text style={styles.smsCatChipText} numberOfLines={1}>
                        {s.category_icon || '📦'} {s.category_name || 'Category'} ▾
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.smsAddBtn}
                      onPress={() => handleAcceptSms(s)}>
                      <Text style={styles.smsAddBtnText}>
                        {s.duplicate_of_txn_id ? 'Add Anyway' : '✓ Add'}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={styles.smsDismissBtn}
                      onPress={() => handleDismissSms(s)}>
                      <Text style={styles.smsDismissBtnText}>✕</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>

          {smsSuggestions.length > 3 && (
            <TouchableOpacity
              style={styles.showMoreBtn}
              onPress={() => setShowAllSuggestions((v) => !v)}>
              <Text style={styles.showMoreText}>
                {showAllSuggestions
                  ? 'Show fewer'
                  : `Show all ${smsSuggestions.length} suggested transactions`}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      ) : (
        Platform.OS === 'android' &&
        smsBindingsCount === 0 &&
        accounts.length > 0 && (
          <TouchableOpacity
            activeOpacity={0.8}
            style={styles.smsSetupBanner}
            onPress={handleOpenBindFlow}>
            <View style={styles.smsSetupLeft}>
              <Text style={styles.smsSetupTitle}>💬 Suggested Transactions from SMS</Text>
              <Text style={styles.smsSetupSub}>
                Pick an account and bind its bank SMS thread (TBC, Credo) to pull transactions
                automatically.
              </Text>
            </View>
            <Text style={styles.smsSetupArrow}>Bind ›</Text>
          </TouchableOpacity>
        )
      )}

      {/* 4. Last 30 Days Expenses Pie Chart by Category */}
      <ExpensePieChartCard
        slices={pieChartData.slices}
        total={pieChartData.total}
        currency={pieChartData.currency}
        days={30}
        accountLabel={selectedAccount ? selectedAccount.name : undefined}
      />

      {/* Section Title for Recent Activity */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>Recent Activity</Text>
        {selectedAccountId && (
          <TouchableOpacity
            onPress={() => router.push(`/account/${selectedAccountId}` as any)}>
            <Text style={styles.accountDetailLink}>Account details ›</Text>
          </TouchableOpacity>
        )}
      </View>
    </View>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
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
              {Platform.OS === 'android' && (
                <TouchableOpacity style={styles.smsPill} onPress={handleOpenBindFlow}>
                  <Text style={styles.smsPillText}>💬 SMS</Text>
                </TouchableOpacity>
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
              onPress={() => {
                setSelectedAccountId(undefined);
                setTxnLimit(INITIAL_RECENT_LIMIT);
              }}>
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
                onPress={() => {
                  setSelectedAccountId(a.id);
                  setTxnLimit(INITIAL_RECENT_LIMIT);
                }}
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

        {/* Scrollable Feed (Pending Approvals + Balance Warning + SMS Suggestions + Activity) */}
        <View style={styles.transactionsSection}>
          <FlatList
            ref={magnetic.scrollRef}
            {...magnetic.scrollProps}
            data={transactions}
            keyExtractor={(item) => item.id}
            ListHeaderComponent={renderFeedTopBlocks}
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
            ListFooterComponent={
              hasMoreTxns ? (
                <TouchableOpacity
                  activeOpacity={0.75}
                  style={styles.loadMoreTxnsBtn}
                  onPress={() => setTxnLimit((prev) => prev + LOAD_MORE_STEP)}>
                  <Text style={styles.loadMoreTxnsText}>Show more transactions</Text>
                </TouchableOpacity>
              ) : undefined
            }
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

      {/* Account Chooser for SMS Thread Binding ("Pick account -> Bind SMS thread -> SMS window") */}
      <KeyboardSheetModal
        visible={accountChooserVisible}
        onClose={() => setAccountChooserVisible(false)}>
        <View style={styles.shiftModalWrap}>
          <Text style={styles.shiftModalTitle}>Pick Account to Bind SMS Thread</Text>
          {accounts.map((acc) => {
            const existingBind = getAccountSmsBinding(acc.id);
            return (
              <TouchableOpacity
                key={acc.id}
                style={styles.accountPickRow}
                onPress={() => {
                  setAccountChooserVisible(false);
                  setBindTargetAccount(acc);
                }}>
                <View style={styles.accountPickLeft}>
                  <Text style={styles.accountPickIcon}>{acc.icon || '💳'}</Text>
                  <View>
                    <Text style={styles.accountPickName}>
                      {acc.name} ({acc.currency})
                    </Text>
                    <Text style={styles.accountPickSub}>
                      {existingBind
                        ? `Bound to "${existingBind.sender_address}"`
                        : 'No SMS thread bound'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.smsActionLink}>
                  {existingBind ? 'Change ›' : 'Bind ›'}
                </Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            style={styles.shiftCancelBtn}
            onPress={() => setAccountChooserVisible(false)}>
            <Text style={styles.shiftCancelText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </KeyboardSheetModal>

      {/* SMS-Like Conversation Thread Picker Window */}
      <SmsThreadPickerModal
        visible={bindTargetAccount !== null}
        account={bindTargetAccount}
        currentBinding={bindTargetAccount ? getAccountSmsBinding(bindTargetAccount.id) : null}
        onBound={() => refreshLocalState()}
        onClose={() => setBindTargetAccount(null)}
      />

      {/* Category Picker for Tweaking an SMS Suggestion Before Adding */}
      <CategoryTreeModal
        visible={editingSuggestionCat !== null}
        categories={categories}
        type={editingSuggestionCat?.type || 'expense'}
        selectedCategoryId={editingSuggestionCat?.category_id}
        onSelect={(cat) => {
          if (editingSuggestionCat) {
            updateSmsSuggestionCategory(editingSuggestionCat.id, cat.id);
            setEditingSuggestionCat(null);
            refreshLocalState();
          }
        }}
        onClose={() => setEditingSuggestionCat(null)}
        onManage={() => {
          setEditingSuggestionCat(null);
          router.push('/categories' as any);
        }}
      />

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
            refreshLocalState();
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
  topBlocksWrap: {
    gap: 12,
    marginBottom: 4,
  },
  approvalSection: {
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
  balanceWarnCard: {
    backgroundColor: '#FFF8E1',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#FFE082',
    gap: 8,
  },
  balanceWarnTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  balanceWarnText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#8D5100',
    lineHeight: 17,
  },
  balanceWarnDismiss: {
    fontSize: 13,
    fontWeight: '700',
    color: '#8D5100',
    paddingHorizontal: 4,
  },
  balanceWarnAdjustBtn: {
    backgroundColor: '#F59F00',
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  balanceWarnAdjustText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
  },
  smsSection: {
    backgroundColor: '#EFF6FF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    gap: 8,
  },
  smsHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  smsSectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1D4ED8',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  smsHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  smsActionLink: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  smsDismissAllLink: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6C757D',
  },
  smsList: {
    gap: 8,
  },
  smsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: '#DBEAFE',
    gap: 8,
  },
  smsCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  smsCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  smsCatIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  smsMeta: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  smsFxNote: {
    fontSize: 11,
    color: '#1D4ED8',
    fontWeight: '600',
    marginTop: 2,
  },
  dupWarnBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFF8E1',
    borderWidth: 1,
    borderColor: '#FFE082',
    borderRadius: 9,
    paddingVertical: 6,
    paddingHorizontal: 9,
    gap: 8,
  },
  dupWarnText: {
    flex: 1,
    fontSize: 11,
    fontWeight: '600',
    color: '#8D5100',
    lineHeight: 15,
  },
  dupLinkBtn: {
    backgroundColor: '#F59F00',
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 7,
  },
  dupLinkBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  smsCardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  smsCatChip: {
    flex: 1.5,
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 10,
    paddingVertical: 7,
    paddingHorizontal: 10,
  },
  smsCatChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#495057',
  },
  smsAddBtn: {
    flex: 1.1,
    backgroundColor: '#007AFF',
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  smsAddBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  smsDismissBtn: {
    width: 34,
    height: 33,
    backgroundColor: '#F1F3F5',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smsDismissBtnText: {
    color: '#6C757D',
    fontWeight: '700',
    fontSize: 13,
  },
  smsLocationLink: {
    fontSize: 11,
    color: '#007AFF',
    fontWeight: '600',
    marginTop: 2,
  },
  showMoreBtn: {
    paddingVertical: 4,
    alignItems: 'center',
  },
  showMoreText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  loadMoreTxnsBtn: {
    marginTop: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  loadMoreTxnsText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#007AFF',
  },
  smsSetupBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    gap: 10,
  },
  smsSetupLeft: {
    flex: 1,
  },
  smsSetupTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#1E3A8A',
  },
  smsSetupSub: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
    lineHeight: 16,
  },
  smsSetupArrow: {
    fontSize: 13,
    fontWeight: '700',
    color: '#007AFF',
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
    gap: 6,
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
  smsPill: {
    backgroundColor: '#EFF6FF',
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 12,
  },
  smsPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1D4ED8',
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
    marginTop: 4,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 2,
    marginBottom: 4,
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
    paddingTop: 50,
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
  accountPickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#E9ECEF',
    borderRadius: 14,
    padding: 13,
  },
  accountPickLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  accountPickIcon: {
    fontSize: 20,
  },
  accountPickName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  accountPickSub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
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
