import React, { useCallback, useMemo, useState } from 'react';
import {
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

import { getBaseCurrency, listAccounts, listTransactions } from '@/db/repo';
import { Account, Transaction } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import {
  convertToBaseCurrency,
  getCachedOrFallbackRates,
  getExchangeRates,
} from '@/services/exchange-rates';
import { formatMoney } from '@/utils/format';

export default function FeedScreen() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | undefined>(undefined);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [baseCurrency, setBaseCurrency] = useState('USD');
  const [fxRates, setFxRates] = useState<Record<string, number>>({});
  const [fxSource, setFxSource] = useState<'live' | 'cache' | 'fallback'>('cache');
  const [refreshing, setRefreshing] = useState(false);

  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const loadData = useCallback(() => {
    try {
      const accs = listAccounts();
      setAccounts(accs);
      const txns = listTransactions(100, 0, selectedAccountId);
      setTransactions(txns);

      const base = getBaseCurrency();
      setBaseCurrency(base);
      const cached = getCachedOrFallbackRates(base);
      setFxRates(cached.rates);
      setFxSource(cached.source);

      // Refresh FX rates in background if multiple currencies exist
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
    }, [loadData])
  );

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

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        {/* Header / Net Worth Banner in Base Currency */}
        <View style={styles.header}>
          <View style={styles.headerTopRow}>
            <Text style={styles.headerSubtitle}>Net Worth ({baseCurrency})</Text>
            {hasMultiCurrency && (
              <Text style={styles.fxCaption}>
                {fxSource === 'fallback' ? 'Approx offline FX' : 'Converted FX'}
              </Text>
            )}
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
            onLayout={magnetic.onLayout}
            onContentSizeChange={magnetic.onContentSizeChange}
            onScrollEndDrag={magnetic.onScrollEndDrag}
            onMomentumScrollEnd={magnetic.onMomentumScrollEnd}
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
    paddingTop: 16,
    paddingBottom: 12,
  },
  headerTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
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
    marginTop: 10,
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
});
