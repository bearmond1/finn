import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { CategoryTreeModal } from '@/components/category-tree-modal';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { TransactionRow } from '@/components/transaction-row';
import {
  TransactionsFilterModal,
  type ExplorerFilterState,
} from '@/components/transactions/transactions-filter-modal';
import {
  expandCategoryWithDescendants,
  getBaseCurrency,
  getCurrentDateString,
  listAccounts,
  listCategories,
  queryTransactions,
  resolvePeriodWindows,
  summarizeFilteredTransactions,
  type FilteredTransactionsSummary,
  type TransactionQueryFilter,
  type TransactionSortOption,
} from '@/db/repo';
import type { Account, Category, Transaction, TransactionType } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { convertToBaseCurrency, getCachedOrFallbackRates } from '@/services/exchange-rates';
import { formatMoney, round2 } from '@/utils/format';
import { subscribeDataChanged } from '@/utils/toast';

const PAGE_SIZE = 40;

const SORT_OPTIONS: Array<{ id: TransactionSortOption; label: string; shortLabel: string }> = [
  { id: 'date_desc', label: 'Newest first', shortLabel: 'Newest' },
  { id: 'date_asc', label: 'Oldest first', shortLabel: 'Oldest' },
  { id: 'amount_desc', label: 'Largest amount', shortLabel: 'Largest' },
  { id: 'amount_asc', label: 'Smallest amount', shortLabel: 'Smallest' },
  { id: 'payee_asc', label: 'Payee A–Z', shortLabel: 'Payee A–Z' },
];

type QuickDateKey = 'all' | '7d' | '30d' | 'this_month' | 'last_month';

function getLastMonthWindow(now = new Date()): { from: string; to: string } {
  const prevYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
  const prevMonth = now.getMonth() === 0 ? 11 : now.getMonth() - 1;
  return {
    from: getCurrentDateString(new Date(prevYear, prevMonth, 1)),
    to: getCurrentDateString(new Date(prevYear, prevMonth + 1, 0)),
  };
}

export default function TransactionsExplorerScreen() {
  const params = useLocalSearchParams<{
    accountId?: string;
    categoryId?: string;
    dateFrom?: string;
    dateTo?: string;
    type?: string;
  }>();

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [baseCurrency, setBaseCurrency] = useState('USD');
  const [fxRates, setFxRates] = useState<Record<string, number>>({});

  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<TransactionSortOption>('date_desc');
  const [filters, setFilters] = useState<ExplorerFilterState>(() => ({
    accountId: typeof params.accountId === 'string' && params.accountId ? params.accountId : undefined,
    categoryId: typeof params.categoryId === 'string' && params.categoryId ? params.categoryId : undefined,
    dateFrom: typeof params.dateFrom === 'string' && params.dateFrom ? params.dateFrom : undefined,
    dateTo: typeof params.dateTo === 'string' && params.dateTo ? params.dateTo : undefined,
    type:
      params.type === 'expense' || params.type === 'income' || params.type === 'transfer'
        ? params.type
        : undefined,
  }));

  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [summary, setSummary] = useState<FilteredTransactionsSummary>({
    totalCount: 0,
    byCurrency: [],
  });
  const [refreshing, setRefreshing] = useState(false);

  const [sortModalVisible, setSortModalVisible] = useState(false);
  const [filterModalVisible, setFilterModalVisible] = useState(false);
  const [categoryPickerVisible, setCategoryPickerVisible] = useState(false);
  const [categoryPickerType, setCategoryPickerType] = useState<TransactionType | 'all'>('all');
  const categoryPickerCallbackRef = useRef<((catId: string | undefined) => void) | null>(null);

  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const loadMetadata = useCallback(() => {
    setAccounts(listAccounts(true));
    setCategories(listCategories(false));
    const base = getBaseCurrency();
    setBaseCurrency(base);
    setFxRates(getCachedOrFallbackRates(base).rates);
  }, []);

  const queryFilter = useMemo<TransactionQueryFilter>(() => {
    const categoryIds = filters.categoryId
      ? expandCategoryWithDescendants(filters.categoryId, categories)
      : undefined;
    return {
      search: search.trim() || undefined,
      accountId: filters.accountId,
      categoryIds,
      type: filters.type,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      minAmount: filters.minAmount,
      maxAmount: filters.maxAmount,
    };
  }, [search, filters, categories]);

  const reloadList = useCallback(() => {
    try {
      const rows = queryTransactions(queryFilter, sort, PAGE_SIZE + 1, 0);
      setHasMore(rows.length > PAGE_SIZE);
      setTransactions(rows.slice(0, PAGE_SIZE));
      setSummary(summarizeFilteredTransactions(queryFilter));
    } catch (e) {
      console.error('Error querying transactions:', e);
    }
  }, [queryFilter, sort]);

  useFocusEffect(
    useCallback(() => {
      loadMetadata();
      reloadList();
      return subscribeDataChanged(() => {
        loadMetadata();
        reloadList();
      });
    }, [loadMetadata, reloadList])
  );

  useEffect(() => {
    reloadList();
  }, [reloadList]);

  const handleLoadMore = useCallback(() => {
    if (!hasMore) return;
    try {
      const nextOffset = transactions.length;
      const rows = queryTransactions(queryFilter, sort, PAGE_SIZE + 1, nextOffset);
      setHasMore(rows.length > PAGE_SIZE);
      if (rows.length > 0) {
        setTransactions((prev) => [...prev, ...rows.slice(0, PAGE_SIZE)]);
      }
    } catch (e) {
      console.error('Error loading more transactions:', e);
    }
  }, [hasMore, transactions.length, queryFilter, sort]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    try {
      loadMetadata();
      reloadList();
    } finally {
      setRefreshing(false);
    }
  }, [loadMetadata, reloadList]);

  const selectedAccount = useMemo(
    () => (filters.accountId ? accounts.find((a) => a.id === filters.accountId) || null : null),
    [accounts, filters.accountId]
  );

  const selectedCategory = useMemo(
    () => (filters.categoryId ? categories.find((c) => c.id === filters.categoryId) || null : null),
    [categories, filters.categoryId]
  );

  const displayCurrency = selectedAccount ? selectedAccount.currency : baseCurrency;

  const convertedTotals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const row of summary.byCurrency) {
      const conv = (amt: number) =>
        row.currency.toUpperCase() === displayCurrency.toUpperCase()
          ? amt
          : convertToBaseCurrency(amt, row.currency, displayCurrency, fxRates);
      income += conv(row.income);
      expense += conv(row.expense);
    }
    return {
      income: round2(income),
      expense: round2(expense),
      net: round2(income - expense),
    };
  }, [summary.byCurrency, displayCurrency, fxRates]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.accountId) count += 1;
    if (filters.categoryId) count += 1;
    if (filters.type) count += 1;
    if (filters.dateFrom || filters.dateTo) count += 1;
    if (filters.minAmount !== undefined || filters.maxAmount !== undefined) count += 1;
    return count;
  }, [filters]);

  const activeQuickDate = useMemo<QuickDateKey | 'custom'>(() => {
    if (!filters.dateFrom && !filters.dateTo) return 'all';
    const w7 = resolvePeriodWindows({ preset: '7d' });
    if (filters.dateFrom === w7.currentStart && filters.dateTo === w7.currentEnd) return '7d';
    const w30 = resolvePeriodWindows({ preset: '30d' });
    if (filters.dateFrom === w30.currentStart && filters.dateTo === w30.currentEnd) return '30d';
    const wm = resolvePeriodWindows({ preset: 'this_month' });
    if (filters.dateFrom === wm.currentStart && filters.dateTo === wm.currentEnd) return 'this_month';
    const lm = getLastMonthWindow();
    if (filters.dateFrom === lm.from && filters.dateTo === lm.to) return 'last_month';
    return 'custom';
  }, [filters.dateFrom, filters.dateTo]);

  const applyQuickDate = (key: QuickDateKey) => {
    if (key === 'all') {
      setFilters((prev) => ({ ...prev, dateFrom: undefined, dateTo: undefined }));
      return;
    }
    if (key === 'last_month') {
      const lm = getLastMonthWindow();
      setFilters((prev) => ({ ...prev, dateFrom: lm.from, dateTo: lm.to }));
      return;
    }
    const win = resolvePeriodWindows({ preset: key });
    setFilters((prev) => ({ ...prev, dateFrom: win.currentStart, dateTo: win.currentEnd }));
  };

  const resetAll = () => {
    setSearch('');
    setFilters({});
  };

  const openCategoryPicker = (
    forType: TransactionType | undefined,
    onPicked: (catId: string | undefined) => void
  ) => {
    setCategoryPickerType(forType === 'income' || forType === 'expense' ? forType : 'all');
    categoryPickerCallbackRef.current = onPicked;
    setCategoryPickerVisible(true);
  };

  const currentSortLabel =
    SORT_OPTIONS.find((s) => s.id === sort)?.shortLabel || 'Newest';

  const handleOpenTransaction = useCallback((id: string) => {
    router.push({ pathname: '/transaction/[id]', params: { id } });
  }, []);

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* Search + Filter Button */}
        <View style={styles.topControls}>
          <View style={styles.searchRow}>
            <View style={styles.searchWrap}>
              <Text style={styles.searchIcon}>🔍</Text>
              <TextInput
                style={styles.searchInput}
                value={search}
                onChangeText={setSearch}
                placeholder="Search payee, note, category, location..."
                placeholderTextColor="#ADB5BD"
                returnKeyType="search"
              />
              {search.length > 0 ? (
                <Pressable
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                  style={styles.clearSearchBtn}
                  onPress={() => setSearch('')}>
                  <Text style={styles.clearSearchText}>✕</Text>
                </Pressable>
              ) : null}
            </View>

            <Pressable
              style={[styles.filterBtn, activeFilterCount > 0 && styles.filterBtnActive]}
              onPress={() => setFilterModalVisible(true)}>
              <Text
                style={[styles.filterBtnText, activeFilterCount > 0 && styles.filterBtnTextActive]}>
                Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
              </Text>
            </Pressable>
          </View>

          {/* 1-Tap Quick Sort & Filter Strip */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.quickStrip}>
            <Pressable style={styles.sortChip} onPress={() => setSortModalVisible(true)}>
              <Text style={styles.sortChipText}>⇅ {currentSortLabel}</Text>
            </Pressable>

            {(
              [
                { id: undefined, label: 'All' },
                { id: 'expense', label: 'Expense' },
                { id: 'income', label: 'Income' },
                { id: 'transfer', label: 'Transfer' },
              ] as Array<{ id: TransactionType | undefined; label: string }>
            ).map((t) => {
              const active = filters.type === t.id;
              return (
                <Pressable
                  key={t.label}
                  style={[styles.quickChip, active && styles.quickChipActive]}
                  onPress={() =>
                    setFilters((prev) => ({
                      ...prev,
                      type: t.id,
                      categoryId: t.id === 'transfer' ? undefined : prev.categoryId,
                    }))
                  }>
                  <Text style={[styles.quickChipText, active && styles.quickChipTextActive]}>
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}

            <View style={styles.stripDivider} />

            {(
              [
                { id: 'all', label: 'All Time' },
                { id: '7d', label: '7D' },
                { id: '30d', label: '30D' },
                { id: 'this_month', label: 'This Month' },
                { id: 'last_month', label: 'Last Month' },
              ] as Array<{ id: QuickDateKey; label: string }>
            ).map((d) => {
              const active = activeQuickDate === d.id;
              return (
                <Pressable
                  key={d.id}
                  style={[styles.quickChip, active && styles.quickChipActive]}
                  onPress={() => applyQuickDate(d.id)}>
                  <Text style={[styles.quickChipText, active && styles.quickChipTextActive]}>
                    {d.label}
                  </Text>
                </Pressable>
              );
            })}

            {activeQuickDate === 'custom' ? (
              <Pressable
                style={[styles.quickChip, styles.quickChipActive]}
                onPress={() => setFilterModalVisible(true)}>
                <Text style={[styles.quickChipText, styles.quickChipTextActive]}>
                  {filters.dateFrom || '…'} → {filters.dateTo || '…'}
                </Text>
              </Pressable>
            ) : null}

            <View style={styles.stripDivider} />

            <Pressable
              style={[styles.quickChip, Boolean(selectedAccount) && styles.quickChipActive]}
              onPress={() => setFilterModalVisible(true)}>
              <Text
                style={[
                  styles.quickChipText,
                  Boolean(selectedAccount) && styles.quickChipTextActive,
                ]}>
                {selectedAccount
                  ? `${selectedAccount.icon || '💳'} ${selectedAccount.name}`
                  : 'Account: All'}
              </Text>
            </Pressable>

            {filters.type !== 'transfer' ? (
              <Pressable
                style={[styles.quickChip, Boolean(selectedCategory) && styles.quickChipActive]}
                onPress={() =>
                  openCategoryPicker(filters.type, (catId) =>
                    setFilters((prev) => ({ ...prev, categoryId: catId }))
                  )
                }>
                <Text
                  style={[
                    styles.quickChipText,
                    Boolean(selectedCategory) && styles.quickChipTextActive,
                  ]}>
                  {selectedCategory
                    ? `${selectedCategory.icon || '📦'} ${selectedCategory.name}`
                    : 'Category: All'}
                </Text>
              </Pressable>
            ) : null}

            {activeFilterCount > 0 || search.trim().length > 0 ? (
              <Pressable style={styles.resetChip} onPress={resetAll}>
                <Text style={styles.resetChipText}>✕ Reset</Text>
              </Pressable>
            ) : null}
          </ScrollView>

          {/* Live Summary Bar */}
          <View style={styles.summaryBar}>
            <Text style={styles.summaryCount}>
              {summary.totalCount} {summary.totalCount === 1 ? 'transaction' : 'transactions'}
            </Text>
            <View style={styles.summaryTotals}>
              {convertedTotals.income > 0 ? (
                <Text style={styles.summaryIncome}>
                  +{formatMoney(convertedTotals.income, convertedTotals.income >= 1000 ? 0 : 2)}
                </Text>
              ) : null}
              {convertedTotals.expense > 0 ? (
                <Text style={styles.summaryExpense}>
                  -{formatMoney(convertedTotals.expense, convertedTotals.expense >= 1000 ? 0 : 2)}
                </Text>
              ) : null}
              <Text style={styles.summaryNet}>
                Net {displayCurrency}{' '}
                {formatMoney(convertedTotals.net, Math.abs(convertedTotals.net) >= 1000 ? 0 : 2)}
              </Text>
            </View>
          </View>
        </View>

        {/* Filtered & Sorted Transactions List */}
        <FlatList
          ref={magnetic.scrollRef}
          {...magnetic.scrollProps}
          data={transactions}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.4}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: magnetic.spacerHeight },
          ]}
          renderItem={({ item }) => (
            <TransactionRow
              transaction={item}
              perspectiveAccountId={filters.accountId}
              onPress={handleOpenTransaction}
            />
          )}
          ListFooterComponent={
            hasMore ? (
              <Pressable style={styles.loadMoreBtn} onPress={handleLoadMore}>
                <Text style={styles.loadMoreBtnText}>Load more</Text>
              </Pressable>
            ) : undefined
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyIcon}>🔎</Text>
              <Text style={styles.emptyTitle}>No matching transactions</Text>
              <Text style={styles.emptySub}>
                Try adjusting your search text, date range, or active filters.
              </Text>
              {activeFilterCount > 0 || search.trim().length > 0 ? (
                <Pressable style={styles.emptyResetBtn} onPress={resetAll}>
                  <Text style={styles.emptyResetBtnText}>Reset all filters</Text>
                </Pressable>
              ) : null}
            </View>
          }
        />
      </KeyboardAvoidingView>

      {/* Quick Sort Bottom Sheet */}
      <KeyboardSheetModal
        visible={sortModalVisible}
        onClose={() => setSortModalVisible(false)}
        maxHeightRatio={0.55}>
        <Text style={styles.sheetTitle}>Sort Transactions</Text>
        <View style={styles.sortOptionsList}>
          {SORT_OPTIONS.map((opt) => {
            const active = sort === opt.id;
            return (
              <Pressable
                key={opt.id}
                style={[styles.sortOptionRow, active && styles.sortOptionRowActive]}
                onPress={() => {
                  setSort(opt.id);
                  setSortModalVisible(false);
                }}>
                <Text style={[styles.sortOptionText, active && styles.sortOptionTextActive]}>
                  {opt.label}
                </Text>
                {active ? <Text style={styles.sortOptionCheck}>✓</Text> : null}
              </Pressable>
            );
          })}
        </View>
      </KeyboardSheetModal>

      {/* Advanced Filters Bottom Sheet */}
      <TransactionsFilterModal
        visible={filterModalVisible}
        value={filters}
        accounts={accounts}
        categories={categories}
        onApply={setFilters}
        onOpenCategoryPicker={(typeHint, cb) => openCategoryPicker(typeHint, cb)}
        onClose={() => setFilterModalVisible(false)}
      />

      {/* Category Tree Picker */}
      <CategoryTreeModal
        visible={categoryPickerVisible}
        categories={categories}
        type={categoryPickerType}
        selectedCategoryId={filters.categoryId}
        onSelect={(cat) => {
          setCategoryPickerVisible(false);
          categoryPickerCallbackRef.current?.(cat.id);
        }}
        onClose={() => setCategoryPickerVisible(false)}
        onManage={() => {
          setCategoryPickerVisible(false);
          router.push('/(tabs)/categories');
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  flex: {
    flex: 1,
  },
  topControls: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E9ECEF',
    paddingTop: 10,
    paddingBottom: 10,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    gap: 8,
  },
  searchWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F3F5',
    borderRadius: 12,
    paddingHorizontal: 10,
    height: 40,
  },
  searchIcon: {
    fontSize: 14,
    marginRight: 6,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#212529',
    paddingVertical: 4,
  },
  clearSearchBtn: {
    padding: 4,
  },
  clearSearchText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6C757D',
  },
  filterBtn: {
    height: 40,
    paddingHorizontal: 13,
    borderRadius: 12,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBtnActive: {
    backgroundColor: '#007AFF',
  },
  filterBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#495057',
  },
  filterBtnTextActive: {
    color: '#FFFFFF',
  },
  quickStrip: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 4,
    gap: 8,
    alignItems: 'center',
  },
  sortChip: {
    backgroundColor: '#212529',
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 10,
  },
  sortChipText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  quickChip: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  quickChipActive: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
  },
  quickChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#495057',
  },
  quickChipTextActive: {
    color: '#007AFF',
    fontWeight: '700',
  },
  stripDivider: {
    width: 1,
    height: 18,
    backgroundColor: '#DEE2E6',
    marginHorizontal: 2,
  },
  resetChip: {
    backgroundColor: '#FFF5F5',
    borderWidth: 1,
    borderColor: '#FFC9C9',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  resetChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#C92A2A',
  },
  summaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 8,
  },
  summaryCount: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
  },
  summaryTotals: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
  },
  summaryIncome: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2B8A3E',
  },
  summaryExpense: {
    fontSize: 12,
    fontWeight: '700',
    color: '#C92A2A',
  },
  summaryNet: {
    fontSize: 12,
    fontWeight: '800',
    color: '#212529',
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  loadMoreBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
    marginTop: 6,
  },
  loadMoreBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#007AFF',
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 56,
    paddingHorizontal: 24,
  },
  emptyIcon: {
    fontSize: 38,
    marginBottom: 8,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 4,
  },
  emptySub: {
    fontSize: 13,
    color: '#6C757D',
    textAlign: 'center',
  },
  emptyResetBtn: {
    marginTop: 14,
    backgroundColor: '#E7F1FF',
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  emptyResetBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#007AFF',
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#212529',
    marginBottom: 12,
  },
  sortOptionsList: {
    gap: 8,
  },
  sortOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  sortOptionRowActive: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
  },
  sortOptionText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#212529',
  },
  sortOptionTextActive: {
    color: '#007AFF',
    fontWeight: '700',
  },
  sortOptionCheck: {
    fontSize: 16,
    fontWeight: '800',
    color: '#007AFF',
  },
});
