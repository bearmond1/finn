import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';

import { AccountFormModal } from '@/components/accounts/account-form-modal';
import { BalanceWarningCard } from '@/components/balance-warning-card';
import { CategoryTreeModal } from '@/components/category-tree-modal';
import { DateTimePickerModal } from '@/components/date-time-picker-modal';
import {
  buildExpensePieSlices,
  ExpensePieChartCard,
} from '@/components/expense-pie-chart';
import { AccountSmsChooserModal } from '@/components/feed/account-sms-chooser-modal';
import { CategoryTrendCard } from '@/components/feed/category-trend-card';
import { NetWorthChartCard } from '@/components/feed/net-worth-chart-card';
import { PendingApprovalsSection } from '@/components/feed/pending-approvals-section';
import { SmsSuggestionsSection } from '@/components/feed/sms-suggestions-section';
import { WidgetSettingsModal } from '@/components/feed/widget-settings-modal';
import { ShiftRecurringModal } from '@/components/shift-recurring-modal';
import { SmsThreadPickerModal } from '@/components/sms-thread-picker-modal';
import { TransactionRow } from '@/components/transaction-row';
import {
  acceptSmsSuggestion,
  type AccountDailyDeltaRow,
  applyOneTapBalanceAdjustment,
  approveRecurringOccurrence,
  buildCategoryTrendComparison,
  buildNetWorthHistorySeries,
  DEFAULT_WIDGET_PERIOD,
  dismissAccountBalanceWarning,
  dismissAllPendingSmsSuggestions,
  dismissSmsSuggestion,
  ExpenseCategoryRow,
  getBaseCurrency,
  getCurrentDateString,
  getNetWorthPeriod,
  getPieChartPeriod,
  getTrendWidgetPeriod,
  getWidgetVisibility,
  linkSmsSuggestionToExisting,
  listAccountBalanceWarnings,
  listAccountDailyDeltasSince,
  listAccounts,
  listCategories,
  listExpensesInRange,
  listPendingApprovalRecurring,
  listPendingSmsSuggestions,
  listSmsBindings,
  listTransactions,
  processAutoSubmitRecurring,
  resolvePeriodWindows,
  restoreDismissedSmsSuggestions,
  restoreRecurringScheduleSnapshot,
  restoreSmsSuggestionPending,
  setNetWorthPeriod,
  setPieChartPeriod,
  setTrendWidgetPeriod,
  setWidgetVisibility,
  shiftNextAndAlterSchedule,
  shiftNextAndKeepSchedule,
  skipRecurringOccurrence,
  updateSmsSuggestionCategory,
  type WidgetPeriodConfig,
  type WidgetVisibilityConfig,
} from '@/db/repo';
import type {
  Account,
  AccountBalanceWarning,
  AccountSmsBinding,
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
import { useLocationSnapshot } from '@/services/location';
import { getErrorMessage } from '@/utils/errors';
import { formatMoney } from '@/utils/format';
import { showToast, subscribeDataChanged } from '@/utils/toast';

type FeedShiftIntent = { mode: 'alter' | 'keep'; rule: RecurringTransaction } | null;

const RECENT_TXN_LIMIT = 7;

export default function FeedScreen() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | undefined>(undefined);
  const fxReqSeqRef = useRef(0);

  const [hasMoreTxns, setHasMoreTxns] = useState(false);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [netWorthPeriod, setNetWorthPeriodState] =
    useState<WidgetPeriodConfig>(DEFAULT_WIDGET_PERIOD);
  const [piePeriod, setPiePeriodState] = useState<WidgetPeriodConfig>(DEFAULT_WIDGET_PERIOD);
  const [trendPeriod, setTrendPeriodState] = useState<WidgetPeriodConfig>(DEFAULT_WIDGET_PERIOD);
  const [widgetVisibility, setWidgetVisibilityState] = useState<WidgetVisibilityConfig>({
    showNetWorthChart: true,
    showPieChart: true,
    showTrend: true,
  });
  const [widgetSettingsVisible, setWidgetSettingsVisible] = useState(false);

  const [rawNetWorthDeltas, setRawNetWorthDeltas] = useState<AccountDailyDeltaRow[]>([]);
  const [rawPieExpenses, setRawPieExpenses] = useState<ExpenseCategoryRow[]>([]);
  const [rawTrendCurrent, setRawTrendCurrent] = useState<ExpenseCategoryRow[]>([]);
  const [rawTrendPrevious, setRawTrendPrevious] = useState<ExpenseCategoryRow[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<RecurringTransaction[]>([]);

  const [bindingsByAccount, setBindingsByAccount] = useState<Record<string, AccountSmsBinding>>({});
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
  const [createAccountVisible, setCreateAccountVisible] = useState(false);

  const loc = useLocationSnapshot();
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const refreshLocalState = useCallback(() => {
    try {
      processAutoSubmitRecurring();
      setPendingApprovals(listPendingApprovalRecurring());

      const accs = listAccounts();
      setAccounts(accs);
      setCategories(listCategories(false));
      const fetchedTxns = listTransactions(RECENT_TXN_LIMIT + 1, 0, selectedAccountId);
      setHasMoreTxns(fetchedTxns.length > RECENT_TXN_LIMIT);
      setTransactions(fetchedTxns.slice(0, RECENT_TXN_LIMIT));

      const nextNetWorthPeriod = getNetWorthPeriod();
      const nextPiePeriod = getPieChartPeriod();
      const nextTrendPeriod = getTrendWidgetPeriod();
      const nextVisibility = getWidgetVisibility();
      setNetWorthPeriodState(nextNetWorthPeriod);
      setPiePeriodState(nextPiePeriod);
      setTrendPeriodState(nextTrendPeriod);
      setWidgetVisibilityState(nextVisibility);

      const nwWin = resolvePeriodWindows(nextNetWorthPeriod);
      const pieWin = resolvePeriodWindows(nextPiePeriod);
      const trendWin = resolvePeriodWindows(nextTrendPeriod);
      setRawNetWorthDeltas(listAccountDailyDeltasSince(nwWin.currentStart, selectedAccountId));
      setRawPieExpenses(listExpensesInRange(pieWin.currentStart, pieWin.currentEnd, selectedAccountId));
      setRawTrendCurrent(
        listExpensesInRange(trendWin.currentStart, trendWin.currentEnd, selectedAccountId)
      );
      setRawTrendPrevious(
        listExpensesInRange(trendWin.previousStart, trendWin.previousEnd, selectedAccountId)
      );

      const bindingMap: Record<string, AccountSmsBinding> = {};
      for (const b of listSmsBindings()) {
        bindingMap[b.account_id] = b;
      }
      setBindingsByAccount(bindingMap);
      setSmsSuggestions(listPendingSmsSuggestions(selectedAccountId));
      setBalanceWarnings(listAccountBalanceWarnings(selectedAccountId));

      const base = getBaseCurrency();
      setBaseCurrency(base);
      const cached = getCachedOrFallbackRates(base);
      setFxRates(cached.rates);
      setFxSource(cached.source);

      const hasMulti = accs.some((a) => a.currency.toUpperCase() !== base.toUpperCase());
      if (hasMulti) {
        const seq = ++fxReqSeqRef.current;
        getExchangeRates(base)
          .then((res) => {
            if (seq === fxReqSeqRef.current) {
              setFxRates(res.rates);
              setFxSource(res.source);
            }
          })
          .catch(() => {
            // Keep cached/fallback rates
          });
      }
    } catch (e) {
      console.error('Error loading feed data:', e);
    }
  }, [selectedAccountId]);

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
      const unsubData = subscribeDataChanged(refreshLocalState);
      const intervalId = setInterval(() => {
        const autoCreated = processAutoSubmitRecurring();
        const dueNow = listPendingApprovalRecurring();
        if (autoCreated > 0) {
          refreshLocalState();
        } else {
          setPendingApprovals(dueNow);
        }
      }, 20000);

      return () => {
        unsubData();
        clearInterval(intervalId);
        fxReqSeqRef.current += 1;
      };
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

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await syncSmsAndReload();
      const base = getBaseCurrency();
      const seq = ++fxReqSeqRef.current;
      const res = await getExchangeRates(base, true);
      if (seq === fxReqSeqRef.current) {
        setFxRates(res.rates);
        setFxSource(res.source);
      }
    } catch (e) {
      console.warn('Feed refresh error:', e);
    } finally {
      setRefreshing(false);
    }
  }, [syncSmsAndReload]);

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

  const netWorthWindow = useMemo(() => resolvePeriodWindows(netWorthPeriod), [netWorthPeriod]);
  const pieWindow = useMemo(() => resolvePeriodWindows(piePeriod), [piePeriod]);
  const trendWindow = useMemo(() => resolvePeriodWindows(trendPeriod), [trendPeriod]);

  const displayCurrency = selectedAccount ? selectedAccount.currency : baseCurrency;

  const netWorthSeries = useMemo(
    () =>
      buildNetWorthHistorySeries({
        accounts,
        dailyDeltas: rawNetWorthDeltas,
        startYmd: netWorthWindow.currentStart,
        endYmd: netWorthWindow.currentEnd,
        displayCurrency,
        fxRates,
        selectedAccountId,
      }),
    [
      accounts,
      rawNetWorthDeltas,
      netWorthWindow.currentStart,
      netWorthWindow.currentEnd,
      displayCurrency,
      fxRates,
      selectedAccountId,
    ]
  );

  const pieChartData = useMemo(
    () => buildExpensePieSlices(rawPieExpenses, displayCurrency, fxRates),
    [rawPieExpenses, displayCurrency, fxRates]
  );

  const trendData = useMemo(
    () =>
      buildCategoryTrendComparison(rawTrendCurrent, rawTrendPrevious, displayCurrency, fxRates),
    [rawTrendCurrent, rawTrendPrevious, displayCurrency, fxRates]
  );

  const openAllTransactions = useCallback(
    (extra?: { categoryId?: string; dateFrom?: string; dateTo?: string; type?: string }) => {
      const params: Record<string, string> = {};
      if (selectedAccountId) params.accountId = selectedAccountId;
      if (extra?.categoryId) params.categoryId = extra.categoryId;
      if (extra?.dateFrom) params.dateFrom = extra.dateFrom;
      if (extra?.dateTo) params.dateTo = extra.dateTo;
      if (extra?.type) params.type = extra.type;
      router.push({ pathname: '/transactions', params });
    },
    [selectedAccountId]
  );

  const handleSaveWidgetSettings = useCallback(
    (next: {
      netWorthPeriod: WidgetPeriodConfig;
      piePeriod: WidgetPeriodConfig;
      trendPeriod: WidgetPeriodConfig;
      visibility: WidgetVisibilityConfig;
    }) => {
      setNetWorthPeriod(next.netWorthPeriod);
      setPieChartPeriod(next.piePeriod);
      setTrendWidgetPeriod(next.trendPeriod);
      setWidgetVisibility(next.visibility);
      refreshLocalState();
    },
    [refreshLocalState]
  );

  const openNewTransaction = useCallback(() => {
    if (selectedAccountId) {
      router.push({ pathname: '/(tabs)/add', params: { accountId: selectedAccountId } });
    } else {
      router.push('/(tabs)/add');
    }
  }, [selectedAccountId]);

  const handleApproveRecurring = useCallback(
    (rule: RecurringTransaction) => {
      try {
        approveRecurringOccurrence(rule.id);
        refreshLocalState();
        showToast({
          message: `Approved ${rule.currency} ${formatMoney(rule.amount)}`,
          tone: 'success',
        });
      } catch (e: unknown) {
        Alert.alert('Approval Failed', getErrorMessage(e, 'Could not record transaction.'));
      }
    },
    [refreshLocalState]
  );

  const handleSkipRecurring = useCallback(
    (rule: RecurringTransaction) => {
      try {
        const snapshot = {
          id: rule.id,
          next_due_date: rule.next_due_date,
          next_override_date: rule.next_override_date ?? null,
          active: rule.active,
        };
        skipRecurringOccurrence(rule.id);
        refreshLocalState();
        showToast({
          message: `Skipped ${rule.payee || rule.category_name || 'recurring occurrence'}`,
          actionLabel: 'Undo',
          onAction: () => {
            restoreRecurringScheduleSnapshot(snapshot);
            refreshLocalState();
          },
        });
      } catch (e: unknown) {
        Alert.alert('Skip Failed', getErrorMessage(e, 'Could not skip occurrence.'));
      }
    },
    [refreshLocalState]
  );

  const handleAcceptSms = useCallback(
    (item: SmsSuggestion) => {
      try {
        acceptSmsSuggestion(item.id);
        refreshLocalState();
        showToast({
          message: `Added ${item.currency} ${formatMoney(item.amount)}`,
          tone: 'success',
        });
      } catch (e: unknown) {
        Alert.alert('Could Not Add', getErrorMessage(e, 'Failed to record suggested transaction.'));
      }
    },
    [refreshLocalState]
  );

  const handleDismissSms = useCallback(
    (item: SmsSuggestion) => {
      dismissSmsSuggestion(item.id);
      refreshLocalState();
      showToast({
        message: `Dismissed ${item.merchant || 'SMS suggestion'}`,
        actionLabel: 'Undo',
        onAction: () => {
          restoreSmsSuggestionPending(item.id);
          refreshLocalState();
        },
      });
    },
    [refreshLocalState]
  );

  const handleLinkDuplicateSms = useCallback(
    (item: SmsSuggestion) => {
      linkSmsSuggestionToExisting(item.id);
      refreshLocalState();
    },
    [refreshLocalState]
  );

  const handleOpenBindFlow = useCallback(() => {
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
  }, [accounts, selectedAccountId]);

  const handleOpenTransaction = useCallback((id: string) => {
    router.push({ pathname: '/transaction/[id]', params: { id } });
  }, []);

  const todayStr = getCurrentDateString();
  const smsBindingsCount = Object.keys(bindingsByAccount).length;

  // Passing a JSX element (not an inline function) keeps FlatList header mounted across renders
  const feedHeader = useMemo(
    () => (
      <View style={styles.topBlocksWrap}>
        <PendingApprovalsSection
          items={pendingApprovals}
          todayStr={todayStr}
          onManageAll={() => router.push('/recurring')}
          onApprove={handleApproveRecurring}
          onShift={setShiftChoiceRule}
          onSkip={handleSkipRecurring}
        />

        {balanceWarnings.map((w) => (
          <BalanceWarningCard
            key={`warn-${w.account_id}`}
            warning={w}
            onAdjust={(accId) => {
              applyOneTapBalanceAdjustment(accId);
              refreshLocalState();
            }}
            onDismiss={(accId) => {
              dismissAccountBalanceWarning(accId);
              refreshLocalState();
            }}
          />
        ))}

        <SmsSuggestionsSection
          suggestions={smsSuggestions}
          showAll={showAllSuggestions}
          smsBindingsCount={smsBindingsCount}
          hasAccounts={accounts.length > 0}
          onToggleShowAll={() => setShowAllSuggestions((v) => !v)}
          onRescan={() => {
            syncSmsAndReload();
          }}
          onDismissAll={() => {
            const dismissedIds = smsSuggestions.map((s) => s.id);
            dismissAllPendingSmsSuggestions(selectedAccountId);
            refreshLocalState();
            showToast({
              message: `Dismissed ${dismissedIds.length} SMS suggestion(s)`,
              actionLabel: 'Undo',
              onAction: () => {
                restoreDismissedSmsSuggestions(dismissedIds);
                refreshLocalState();
              },
            });
          }}
          onPickCategory={setEditingSuggestionCat}
          onOpenLocation={(lat, lon) =>
            router.push({ pathname: '/map', params: { lat: String(lat), lon: String(lon) } })
          }
          onLinkDuplicate={handleLinkDuplicateSms}
          onAccept={handleAcceptSms}
          onDismiss={handleDismissSms}
          onOpenBindFlow={handleOpenBindFlow}
        />

        {widgetVisibility.showNetWorthChart !== false && accounts.length > 0 ? (
          <NetWorthChartCard
            series={netWorthSeries}
            periodLabel={netWorthWindow.label}
            accountLabel={selectedAccount ? selectedAccount.name : undefined}
            onOpenSettings={() => setWidgetSettingsVisible(true)}
          />
        ) : null}

        {widgetVisibility.showPieChart ? (
          <ExpensePieChartCard
            slices={pieChartData.slices}
            total={pieChartData.total}
            currency={pieChartData.currency}
            days={pieWindow.dayCount}
            periodLabel={pieWindow.label}
            periodShortLabel={pieWindow.shortLabel}
            accountLabel={selectedAccount ? selectedAccount.name : undefined}
            onOpenSettings={() => setWidgetSettingsVisible(true)}
            onSelectCategory={(catId) =>
              openAllTransactions({
                categoryId: catId,
                dateFrom: pieWindow.currentStart,
                dateTo: pieWindow.currentEnd,
                type: 'expense',
              })
            }
          />
        ) : null}

        {widgetVisibility.showTrend ? (
          <CategoryTrendCard
            trend={trendData}
            periodLabel={trendWindow.label}
            previousLabel={trendWindow.previousLabel}
            accountLabel={selectedAccount ? selectedAccount.name : undefined}
            onOpenSettings={() => setWidgetSettingsVisible(true)}
            onSelectCategory={(catId) =>
              openAllTransactions({
                categoryId: catId,
                dateFrom: trendWindow.currentStart,
                dateTo: trendWindow.currentEnd,
                type: 'expense',
              })
            }
          />
        ) : null}

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Recent Activity</Text>
          <View style={styles.sectionHeaderRight}>
            {selectedAccountId ? (
              <Pressable
                onPress={() =>
                  router.push({ pathname: '/account/[id]', params: { id: selectedAccountId } })
                }>
                <Text style={styles.accountDetailLink}>Account ›</Text>
              </Pressable>
            ) : null}
            <Pressable onPress={() => openAllTransactions()}>
              <Text style={styles.accountDetailLink}>All ›</Text>
            </Pressable>
          </View>
        </View>
      </View>
    ),
    [
      accounts.length,
      balanceWarnings,
      handleAcceptSms,
      handleApproveRecurring,
      handleDismissSms,
      handleLinkDuplicateSms,
      handleOpenBindFlow,
      handleSkipRecurring,
      netWorthSeries,
      netWorthWindow.label,
      openAllTransactions,
      pendingApprovals,
      pieChartData,
      pieWindow,
      refreshLocalState,
      selectedAccount,
      selectedAccountId,
      showAllSuggestions,
      smsBindingsCount,
      smsSuggestions,
      syncSmsAndReload,
      todayStr,
      trendData,
      trendWindow,
      widgetVisibility,
    ]
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <View style={styles.header}>
          <View style={styles.headerTopRow}>
            <View style={styles.headerTitleCol}>
              <Text style={styles.headerSubtitle}>Net Worth ({baseCurrency})</Text>
              {hasMultiCurrency ? (
                <Text style={styles.fxCaption}>
                  {fxSource === 'fallback' ? 'Approx offline FX' : 'Converted FX'}
                </Text>
              ) : null}
            </View>
            <View style={styles.headerRightTools}>
              {Platform.OS === 'android' ? (
                <Pressable hitSlop={6} style={styles.smsPill} onPress={handleOpenBindFlow}>
                  <Text style={styles.smsPillText}>💬 SMS</Text>
                </Pressable>
              ) : null}
              <Pressable
                hitSlop={6}
                style={styles.recurringPill}
                onPress={() => router.push('/recurring')}>
                <Text style={styles.recurringPillText}>↻ Recurring</Text>
              </Pressable>
              <Pressable
                hitSlop={8}
                style={styles.widgetSettingsPill}
                accessibilityRole="button"
                accessibilityLabel="Widget settings"
                onPress={() => setWidgetSettingsVisible(true)}>
                <Text style={styles.widgetSettingsPillText}>⚙</Text>
              </Pressable>
            </View>
          </View>
          <Text style={styles.headerAmount}>
            {baseCurrency} {formatMoney(totalNetWorth)}
          </Text>
        </View>

        <View style={styles.accountsSection}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.accountsList}>
            <Pressable
              style={[
                styles.accountChip,
                selectedAccountId === undefined && styles.accountChipActive,
              ]}
              onPress={() => {
                setSelectedAccountId(undefined);
              }}>
              <Text
                style={[
                  styles.accountChipText,
                  selectedAccountId === undefined && styles.accountChipTextActive,
                ]}>
                All Accounts
              </Text>
            </Pressable>

            {accounts.map((a) => {
              const isSelected = selectedAccountId === a.id;
              return (
                <Pressable
                  key={a.id}
                  style={[styles.accountChip, isSelected && styles.accountChipActive]}
                  onPress={() => {
                    setSelectedAccountId(a.id);
                  }}
                  onLongPress={() =>
                    router.push({ pathname: '/account/[id]', params: { id: a.id } })
                  }>
                  <Text style={styles.accountIcon}>{a.icon || '💳'}</Text>
                  <View>
                    <Text
                      style={[
                        styles.accountChipText,
                        isSelected && styles.accountChipTextActive,
                      ]}>
                      {a.name}
                    </Text>
                    <Text style={styles.accountChipBalance}>
                      {a.currency} {formatMoney(a.balance || 0)}
                    </Text>
                  </View>
                  {isSelected ? (
                    <Pressable
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ${a.name} details`}
                      style={styles.accountOpenBadge}
                      onPress={() =>
                        router.push({ pathname: '/account/[id]', params: { id: a.id } })
                      }>
                      <Text style={styles.accountOpenBadgeText}>Details ›</Text>
                    </Pressable>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={styles.transactionsSection}>
          <FlatList
            ref={magnetic.scrollRef}
            {...magnetic.scrollProps}
            data={transactions}
            keyExtractor={(item) => item.id}
            ListHeaderComponent={feedHeader}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
            contentContainerStyle={[
              styles.listContent,
              { paddingBottom: magnetic.spacerHeight },
            ]}
            renderItem={({ item }) => (
              <TransactionRow
                transaction={item}
                perspectiveAccountId={selectedAccountId}
                onPress={handleOpenTransaction}
              />
            )}
            ListFooterComponent={
              hasMoreTxns ? (
                <Pressable
                  style={styles.loadMoreTxnsBtn}
                  onPress={() => openAllTransactions()}>
                  <Text style={styles.loadMoreTxnsText}>Show more transactions ›</Text>
                </Pressable>
              ) : undefined
            }
            ListEmptyComponent={
              accounts.length === 0 ? (
                <View style={styles.emptyContainer}>
                  <Text style={styles.emptyIcon}>🏦</Text>
                  <Text style={styles.emptyTitle}>Create your first account</Text>
                  <Text style={styles.emptySubtitle}>
                    Add a checking, card, or cash account before recording transactions.
                  </Text>
                  <Pressable
                    style={styles.emptyCtaBtn}
                    onPress={() => setCreateAccountVisible(true)}>
                    <Text style={styles.emptyCtaText}>+ Create First Account</Text>
                  </Pressable>
                </View>
              ) : (
                <View style={styles.emptyContainer}>
                  <Text style={styles.emptyIcon}>📝</Text>
                  <Text style={styles.emptyTitle}>No transactions recorded</Text>
                  <Text style={styles.emptySubtitle}>
                    Tap + in the bottom-right corner to add a transaction.
                  </Text>
                </View>
              )
            }
          />
        </View>

        <Pressable
          style={({ pressed }) => [styles.fab, pressed && styles.fabPressed]}
          accessibilityLabel="New Transaction"
          accessibilityRole="button"
          onPress={openNewTransaction}>
          <Text style={styles.fabIcon}>+</Text>
        </Pressable>
      </View>

      <WidgetSettingsModal
        visible={widgetSettingsVisible}
        netWorthPeriod={netWorthPeriod}
        piePeriod={piePeriod}
        trendPeriod={trendPeriod}
        visibility={widgetVisibility}
        onSave={handleSaveWidgetSettings}
        onClose={() => setWidgetSettingsVisible(false)}
      />

      <AccountFormModal
        visible={createAccountVisible}
        existingCurrencies={accounts.map((a) => a.currency)}
        isoCountryCode={loc.isoCountryCode}
        onSaved={refreshLocalState}
        onClose={() => setCreateAccountVisible(false)}
      />

      <AccountSmsChooserModal
        visible={accountChooserVisible}
        accounts={accounts}
        bindingsByAccount={bindingsByAccount}
        onSelect={setBindTargetAccount}
        onClose={() => setAccountChooserVisible(false)}
      />

      <SmsThreadPickerModal
        visible={bindTargetAccount !== null}
        account={bindTargetAccount}
        currentBinding={bindTargetAccount ? bindingsByAccount[bindTargetAccount.id] || null : null}
        onBound={refreshLocalState}
        onClose={() => setBindTargetAccount(null)}
      />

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
          router.push('/(tabs)/categories');
        }}
      />

      <ShiftRecurringModal
        rule={shiftChoiceRule}
        onClose={() => setShiftChoiceRule(null)}
        onChooseMode={(mode) => {
          if (!shiftChoiceRule) return;
          const rule = shiftChoiceRule;
          setShiftChoiceRule(null);
          setShiftPickerIntent({ mode, rule });
        }}
      />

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
          } catch (e: unknown) {
            Alert.alert('Shift Failed', getErrorMessage(e, 'Could not shift recurring schedule.'));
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
  header: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E9ECEF',
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
    gap: 8,
  },
  headerTitleCol: {
    flexShrink: 1,
  },
  headerSubtitle: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6C757D',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  headerRightTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  fxCaption: {
    fontSize: 11,
    color: '#868E96',
    fontWeight: '600',
    marginTop: 1,
  },
  smsPill: {
    backgroundColor: '#E7F5FF',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  smsPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  recurringPill: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  recurringPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#495057',
  },
  widgetSettingsPill: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  widgetSettingsPillText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#495057',
  },
  headerAmount: {
    fontSize: 30,
    fontWeight: '800',
    color: '#212529',
  },
  accountsSection: {
    paddingVertical: 12,
  },
  accountsList: {
    paddingHorizontal: 20,
    gap: 10,
  },
  accountChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  accountChipActive: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
  },
  accountIcon: {
    fontSize: 18,
  },
  accountChipText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
  },
  accountChipTextActive: {
    color: '#007AFF',
    fontWeight: '700',
  },
  accountChipBalance: {
    fontSize: 11,
    color: '#6C757D',
    marginTop: 1,
  },
  accountOpenBadge: {
    marginLeft: 4,
    backgroundColor: '#007AFF',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 9,
  },
  accountOpenBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  transactionsSection: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 20,
  },
  topBlocksWrap: {
    paddingTop: 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
    marginBottom: 10,
  },
  sectionHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  accountDetailLink: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
  },
  loadMoreTxnsBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  loadMoreTxnsText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#007AFF',
  },
  emptyContainer: {
    alignItems: 'center',
    paddingVertical: 44,
    paddingHorizontal: 24,
  },
  emptyIcon: {
    fontSize: 40,
    marginBottom: 8,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 4,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#6C757D',
    textAlign: 'center',
  },
  emptyCtaBtn: {
    marginTop: 14,
    backgroundColor: '#007AFF',
    paddingVertical: 11,
    paddingHorizontal: 18,
    borderRadius: 14,
  },
  emptyCtaText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#007AFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#007AFF',
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  fabPressed: {
    opacity: 0.85,
  },
  fabIcon: {
    fontSize: 30,
    color: '#FFFFFF',
    fontWeight: '400',
    lineHeight: 34,
  },
});
