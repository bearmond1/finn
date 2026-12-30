import React, { useCallback, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { AccountFormModal } from '@/components/accounts/account-form-modal';
import { AccountSmsSyncCard } from '@/components/accounts/account-sms-sync-card';
import { SmsThreadPickerModal } from '@/components/sms-thread-picker-modal';
import { TransactionRow } from '@/components/transaction-row';
import {
  applyOneTapBalanceAdjustment,
  countTransactionsForAccount,
  dismissAccountBalanceWarning,
  getAccount,
  getAccountSmsBinding,
  listAccountBalanceWarnings,
  listTransactions,
  unbindAccountSmsThread,
  updateAccount,
} from '@/db/repo';
import type {
  Account,
  AccountBalanceWarning,
  AccountSmsBinding,
  Transaction,
} from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { syncBoundSmsThreads, syncWatchedSmsSenders } from '@/services/sms-sync';
import { formatMoney } from '@/utils/format';
import { subscribeDataChanged } from '@/utils/toast';

const PREVIEW_LIMIT = 40;

export default function AccountDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const magnetic = useMagneticScroll();

  const [account, setAccount] = useState<Account | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [totalTxnCount, setTotalTxnCount] = useState(0);
  const [smsBinding, setSmsBinding] = useState<AccountSmsBinding | null>(null);
  const [balanceWarning, setBalanceWarning] = useState<AccountBalanceWarning | null>(null);
  const [smsPickerVisible, setSmsPickerVisible] = useState(false);
  const [editVisible, setEditVisible] = useState(false);

  const loadAccount = useCallback(() => {
    if (!id) return;
    try {
      const acc = getAccount(String(id));
      setAccount(acc);
      if (acc) {
        setTransactions(listTransactions(PREVIEW_LIMIT, 0, acc.id));
        setTotalTxnCount(countTransactionsForAccount(acc.id));
        setSmsBinding(getAccountSmsBinding(acc.id));
        setBalanceWarning(listAccountBalanceWarnings(acc.id)[0] || null);
      }
    } catch (e) {
      console.error('Error loading account detail:', e);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadAccount();
      const unsubData = subscribeDataChanged(loadAccount);
      if (id) {
        syncBoundSmsThreads(String(id))
          .then(() => {
            if (active) loadAccount();
          })
          .catch(() => {});
      }
      return () => {
        active = false;
        unsubData();
      };
    }, [id, loadAccount])
  );

  const handleToggleArchive = useCallback(() => {
    if (!account) return;
    const nextArchived = !account.archived;
    Alert.alert(
      nextArchived ? 'Archive Account' : 'Restore Account',
      nextArchived
        ? `Archive "${account.name}"? History is preserved, and it will be hidden from active lists.`
        : `Restore "${account.name}" to active accounts?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: nextArchived ? 'Archive' : 'Restore',
          onPress: () => {
            updateAccount(account.id, { archived: nextArchived });
            loadAccount();
          },
        },
      ]
    );
  }, [account, loadAccount]);

  const handleOpenTransaction = useCallback((txnId: string) => {
    router.push({ pathname: '/transaction/[id]', params: { id: txnId } });
  }, []);

  const listHeader = useMemo(() => {
    if (!account) return null;
    return (
      <View style={styles.headerWrap}>
        <View style={styles.heroCard}>
          <View style={styles.heroTop}>
            <View style={styles.iconBox}>
              <Text style={styles.heroIcon}>{account.icon || '💳'}</Text>
            </View>
            <View style={styles.heroMeta}>
              <View style={styles.nameRow}>
                <Text style={styles.accountName}>{account.name}</Text>
                {account.archived ? (
                  <View style={styles.archivedBadge}>
                    <Text style={styles.archivedBadgeText}>Archived</Text>
                  </View>
                ) : null}
              </View>
              <Text style={styles.accountSub}>
                {account.type.toUpperCase()} • {account.currency}
              </Text>
            </View>
          </View>

          <Text style={styles.balanceLabel}>Current Balance</Text>
          <Text style={styles.balanceValue}>
            {account.currency} {formatMoney(account.balance || 0)}
          </Text>

          <View style={styles.metaStrip}>
            <Text style={styles.metaItem}>
              Initial: {account.currency} {formatMoney(Number(account.initial_balance))}
            </Text>
            <Text style={styles.metaItem}>Created: {account.created_at.slice(0, 10)}</Text>
          </View>

          {account.note ? <Text style={styles.noteBox}>{account.note}</Text> : null}

          <View style={styles.actionRow}>
            {!account.archived ? (
              <Pressable
                style={styles.primaryAction}
                onPress={() =>
                  router.push({ pathname: '/(tabs)/add', params: { accountId: account.id } })
                }>
                <Text style={styles.primaryActionText}>+ Add Transaction</Text>
              </Pressable>
            ) : null}
            <Pressable style={styles.secondaryAction} onPress={() => setEditVisible(true)}>
              <Text style={styles.secondaryActionText}>Edit</Text>
            </Pressable>
            <Pressable style={styles.secondaryAction} onPress={handleToggleArchive}>
              <Text style={styles.secondaryActionText}>
                {account.archived ? 'Restore' : 'Archive'}
              </Text>
            </Pressable>
          </View>
        </View>

        <AccountSmsSyncCard
          account={account}
          smsBinding={smsBinding}
          balanceWarning={balanceWarning}
          onOpenPicker={() => setSmsPickerVisible(true)}
          onRescan={() => {
            syncBoundSmsThreads(account.id)
              .then(() => loadAccount())
              .catch(() => {});
          }}
          onUnbind={() => {
            unbindAccountSmsThread(account.id);
            syncWatchedSmsSenders();
            loadAccount();
          }}
          onAdjustBalance={() => {
            applyOneTapBalanceAdjustment(account.id);
            loadAccount();
          }}
          onDismissWarning={() => {
            dismissAccountBalanceWarning(account.id);
            loadAccount();
          }}
        />

        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Transactions ({totalTxnCount})</Text>
          {totalTxnCount > 0 ? (
            <Pressable
              hitSlop={8}
              onPress={() =>
                router.push({ pathname: '/transactions', params: { accountId: account.id } })
              }>
              <Text style={styles.explorerLink}>Search & Filter ›</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }, [account, balanceWarning, handleToggleArchive, loadAccount, smsBinding, totalTxnCount]);

  if (!account) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['bottom']}>
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyText}>Account not found.</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <FlatList
        ref={magnetic.scrollRef}
        {...magnetic.scrollProps}
        data={transactions}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: magnetic.spacerHeight },
        ]}
        ListHeaderComponent={listHeader ?? undefined}
        renderItem={({ item }) => (
          <TransactionRow
            transaction={item}
            perspectiveAccountId={account.id}
            onPress={handleOpenTransaction}
          />
        )}
        ListFooterComponent={
          totalTxnCount > PREVIEW_LIMIT ? (
            <Pressable
              style={styles.viewAllFooterBtn}
              onPress={() =>
                router.push({ pathname: '/transactions', params: { accountId: account.id } })
              }>
              <Text style={styles.viewAllFooterText}>
                Search & filter all {totalTxnCount} transactions ›
              </Text>
            </Pressable>
          ) : undefined
        }
        ListEmptyComponent={
          <View style={styles.emptyTxns}>
            <Text style={styles.emptyTxnsText}>No transactions in this account yet.</Text>
          </View>
        }
      />

      <AccountFormModal
        visible={editVisible}
        editingAccount={account}
        onSaved={loadAccount}
        onClose={() => setEditVisible(false)}
      />

      <SmsThreadPickerModal
        visible={smsPickerVisible}
        account={account}
        currentBinding={smsBinding}
        onBound={loadAccount}
        onClose={() => setSmsPickerVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8F9FA',
  },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontSize: 15,
    color: '#6C757D',
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 14,
  },
  headerWrap: {
    marginBottom: 4,
  },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  iconBox: {
    width: 50,
    height: 50,
    borderRadius: 16,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroIcon: {
    fontSize: 24,
  },
  heroMeta: {
    flex: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  accountName: {
    fontSize: 20,
    fontWeight: '700',
    color: '#212529',
  },
  archivedBadge: {
    backgroundColor: '#E9ECEF',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  archivedBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#6C757D',
  },
  accountSub: {
    fontSize: 13,
    color: '#6C757D',
    marginTop: 2,
  },
  balanceLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#868E96',
    textTransform: 'uppercase',
  },
  balanceValue: {
    fontSize: 28,
    fontWeight: '800',
    color: '#212529',
    marginTop: 2,
  },
  metaStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F3F5',
  },
  metaItem: {
    fontSize: 12,
    color: '#6C757D',
  },
  noteBox: {
    marginTop: 10,
    backgroundColor: '#F8F9FA',
    padding: 10,
    borderRadius: 10,
    fontSize: 13,
    color: '#495057',
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
  },
  primaryAction: {
    flex: 2,
    backgroundColor: '#007AFF',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  primaryActionText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  secondaryAction: {
    flex: 1,
    backgroundColor: '#F1F3F5',
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryActionText: {
    color: '#212529',
    fontWeight: '700',
    fontSize: 13,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  explorerLink: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
  },
  viewAllFooterBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 14,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  viewAllFooterText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#007AFF',
  },
  emptyTxns: {
    alignItems: 'center',
    paddingVertical: 32,
  },
  emptyTxnsText: {
    fontSize: 14,
    color: '#868E96',
  },
});
