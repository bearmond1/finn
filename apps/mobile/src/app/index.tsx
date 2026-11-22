import React, { useState, useCallback } from 'react';
import {
  StyleSheet,
  View,
  Text,
  FlatList,
  TouchableOpacity,
  ScrollView,
  RefreshControl,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, router } from 'expo-router';

import { listAccounts, listTransactions, deleteTransaction } from '../db/repo';
import { Account, Transaction } from '../db/types';

export default function FeedScreen() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string | undefined>(undefined);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const loadData = useCallback(() => {
    try {
      const accs = listAccounts();
      setAccounts(accs);
      const txns = listTransactions(100, 0, selectedAccountId);
      setTransactions(txns);
    } catch (e: any) {
      console.error('Error loading feed data:', e);
    }
  }, [selectedAccountId]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const onRefresh = () => {
    setRefreshing(true);
    loadData();
    setRefreshing(false);
  };

  const handleDelete = (id: string) => {
    Alert.alert('Delete Transaction', 'Are you sure you want to delete this transaction?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteTransaction(id);
          loadData();
        },
      },
    ]);
  };

  const totalNetWorth = accounts.reduce((acc, curr) => acc + (curr.balance || 0), 0);
  const primaryCurrency = accounts.length > 0 ? accounts[0].currency : 'USD';

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        {/* Header / Net Worth Banner */}
        <View style={styles.header}>
          <Text style={styles.headerSubtitle}>Net Worth</Text>
          <Text style={styles.headerAmount}>
            {primaryCurrency} {totalNetWorth.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </Text>
        </View>

        {/* Accounts Horizontal Scroll */}
        <View style={styles.accountsSection}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.accountsList}>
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
                onPress={() => setSelectedAccountId(a.id)}>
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
                    {a.currency} {(a.balance || 0).toFixed(2)}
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
            <TouchableOpacity onPress={() => router.push('/add')}>
              <Text style={styles.addLink}>+ New</Text>
            </TouchableOpacity>
          </View>

          <FlatList
            data={transactions}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
            contentContainerStyle={styles.listContent}
            renderItem={({ item }) => {
              const isIncome = item.type === 'income';
              const isTransfer = item.type === 'transfer';
              const sign = isIncome ? '+' : isTransfer ? '⇄' : '-';
              const amountColor = isIncome ? '#2E7D32' : isTransfer ? '#1565C0' : '#D32F2F';

              return (
                <View style={styles.transactionCard}>
                  <View style={styles.txnLeft}>
                    <View style={styles.iconContainer}>
                      <Text style={styles.txnIcon}>{item.category_icon || '📦'}</Text>
                    </View>
                    <View style={styles.txnDetails}>
                      <Text style={styles.txnTitle} numberOfLines={1}>
                        {item.payee || item.category_name || 'Transaction'}
                      </Text>
                      <View style={styles.txnSubRow}>
                        <Text style={styles.txnCategory}>{item.category_name || item.type}</Text>
                        <Text style={styles.txnDot}>•</Text>
                        <Text style={styles.txnAccount}>{item.account_name}</Text>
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
                      {sign} {item.currency} {Number(item.amount).toFixed(2)}
                    </Text>
                    <TouchableOpacity onPress={() => handleDelete(item.id)} style={styles.deleteBtn}>
                      <Text style={styles.deleteBtnText}>✕</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            }}
            ListEmptyComponent={
              <View style={styles.emptyContainer}>
                <Text style={styles.emptyIcon}>📝</Text>
                <Text style={styles.emptyTitle}>No transactions recorded</Text>
                <Text style={styles.emptySubtitle}>Log your first expense or income below.</Text>
                <TouchableOpacity style={styles.emptyAddBtn} onPress={() => router.push('/add')}>
                  <Text style={styles.emptyAddBtnText}>Add Transaction</Text>
                </TouchableOpacity>
              </View>
            }
          />
        </View>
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
  headerSubtitle: {
    fontSize: 13,
    color: '#6C757D',
    textTransform: 'uppercase',
    fontWeight: '600',
    letterSpacing: 0.5,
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
  addLink: {
    fontSize: 15,
    fontWeight: '600',
    color: '#007AFF',
  },
  listContent: {
    paddingBottom: 100,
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
  },
  txnDot: {
    marginHorizontal: 4,
    fontSize: 10,
    color: '#ADB5BD',
  },
  txnAccount: {
    fontSize: 12,
    color: '#6C757D',
  },
  txnTime: {
    fontSize: 12,
    color: '#ADB5BD',
  },
  txnRight: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  txnAmount: {
    fontSize: 15,
    fontWeight: '700',
  },
  deleteBtn: {
    paddingTop: 4,
    paddingLeft: 8,
  },
  deleteBtnText: {
    fontSize: 11,
    color: '#CED4DA',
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
  emptyAddBtn: {
    marginTop: 20,
    backgroundColor: '#007AFF',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 24,
  },
  emptyAddBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 15,
  },
});
