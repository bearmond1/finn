import React, { useCallback, useState } from 'react';
import {
  Alert,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { EmojiPicker } from '@/components/emoji-picker';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import { SmsThreadPickerModal } from '@/components/sms-thread-picker-modal';
import {
  applyOneTapBalanceAdjustment,
  dismissAccountBalanceWarning,
  getAccount,
  getAccountSmsBinding,
  listAccountBalanceWarnings,
  listTransactions,
  unbindAccountSmsThread,
  updateAccount,
} from '@/db/repo';
import {
  Account,
  AccountBalanceWarning,
  AccountSmsBinding,
  AccountType,
  Transaction,
} from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { syncBoundSmsThreads, syncWatchedSmsSenders } from '@/services/sms-sync';
import { formatMoney, isPrefilledZero } from '@/utils/format';

const ACCOUNT_TYPES: { type: AccountType; label: string; icon: string }[] = [
  { type: 'checking', label: 'Checking', icon: '💳' },
  { type: 'savings', label: 'Savings', icon: '🏦' },
  { type: 'credit', label: 'Credit Card', icon: '💳' },
  { type: 'cash', label: 'Cash Wallet', icon: '💵' },
  { type: 'investment', label: 'Investment', icon: '📈' },
];

export default function AccountDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const magnetic = useMagneticScroll();

  const [account, setAccount] = useState<Account | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [smsBinding, setSmsBinding] = useState<AccountSmsBinding | null>(null);
  const [balanceWarning, setBalanceWarning] = useState<AccountBalanceWarning | null>(null);
  const [smsPickerVisible, setSmsPickerVisible] = useState(false);

  const [editVisible, setEditVisible] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('checking');
  const [initialBalanceStr, setInitialBalanceStr] = useState('0');
  const [icon, setIcon] = useState('💳');
  const [note, setNote] = useState('');

  const loadAccount = useCallback(() => {
    if (!id) return;
    try {
      const acc = getAccount(String(id));
      setAccount(acc);
      if (acc) {
        setName(acc.name);
        setType(acc.type);
        setInitialBalanceStr(String(acc.initial_balance));
        setIcon(acc.icon || '💳');
        setNote(acc.note || '');
        setTransactions(listTransactions(200, 0, acc.id));
        setSmsBinding(getAccountSmsBinding(acc.id));
        setBalanceWarning(listAccountBalanceWarnings(acc.id)[0] || null);
      }
    } catch (e) {
      console.error('Error loading account detail:', e);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      loadAccount();
      if (id) {
        syncBoundSmsThreads(String(id)).then(() => {
          loadAccount();
        });
      }
    }, [id, loadAccount])
  );

  const handleSaveEdit = () => {
    if (!account) return;
    if (!name.trim()) {
      Alert.alert('Validation Error', 'Account name is required.');
      return;
    }
    const trimmedInitial = initialBalanceStr.trim();
    const parsedInitial =
      trimmedInitial === '' ? 0 : parseFloat(trimmedInitial.replace(',', '.'));
    if (!Number.isFinite(parsedInitial)) {
      Alert.alert('Validation Error', 'Initial balance must be a valid number.');
      return;
    }
    try {
      updateAccount(account.id, {
        name: name.trim(),
        type,
        initial_balance: parsedInitial,
        icon: icon.trim() || '💳',
        note: note.trim() || null,
      });
      setEditVisible(false);
      loadAccount();
    } catch (e: any) {
      Alert.alert('Update Failed', e.message || 'Could not update account.');
    }
  };

  const handleToggleArchive = () => {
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
  };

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
        ListHeaderComponent={
          <View style={styles.headerWrap}>
            {/* Summary Card */}
            <View style={styles.heroCard}>
              <View style={styles.heroTop}>
                <View style={styles.iconBox}>
                  <Text style={styles.heroIcon}>{account.icon || '💳'}</Text>
                </View>
                <View style={styles.heroMeta}>
                  <View style={styles.nameRow}>
                    <Text style={styles.accountName}>{account.name}</Text>
                    {account.archived && (
                      <View style={styles.archivedBadge}>
                        <Text style={styles.archivedBadgeText}>Archived</Text>
                      </View>
                    )}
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
                <Text style={styles.metaItem}>
                  Created: {account.created_at.slice(0, 10)}
                </Text>
              </View>

              {account.note ? (
                <Text style={styles.noteBox}>{account.note}</Text>
              ) : null}

              {/* Action Buttons */}
              <View style={styles.actionRow}>
                {!account.archived && (
                  <TouchableOpacity
                    style={styles.primaryAction}
                    onPress={() =>
                      router.push({ pathname: '/add', params: { accountId: account.id } } as any)
                    }>
                    <Text style={styles.primaryActionText}>+ Add Transaction</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={styles.secondaryAction}
                  onPress={() => setEditVisible(true)}>
                  <Text style={styles.secondaryActionText}>Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.secondaryAction}
                  onPress={handleToggleArchive}>
                  <Text style={styles.secondaryActionText}>
                    {account.archived ? 'Restore' : 'Archive'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* SMS Thread Binding & Balance Reconciliation Card */}
            <View style={styles.smsCard}>
              <View style={styles.smsHeaderRow}>
                <View style={styles.smsTitleCol}>
                  <Text style={styles.smsCardTitle}>SMS Transaction Sync</Text>
                  <Text style={styles.smsCardSub}>
                    {smsBinding
                      ? `Bound to "${smsBinding.sender_address}"`
                      : 'Bind a bank SMS thread to suggest transactions for this account'}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.smsBindBtn}
                  onPress={() => setSmsPickerVisible(true)}>
                  <Text style={styles.smsBindBtnText}>
                    {smsBinding ? 'Change Thread' : '💬 Bind SMS'}
                  </Text>
                </TouchableOpacity>
              </View>

              {smsBinding && (
                <View style={styles.smsMetaRow}>
                  <Text style={styles.smsMetaText}>
                    {smsBinding.last_sms_balance != null
                      ? `Latest SMS Balance: ${smsBinding.last_sms_balance_currency || account.currency} ${formatMoney(Number(smsBinding.last_sms_balance))}`
                      : 'No balance line seen in recent SMS'}
                  </Text>
                  <View style={styles.smsInlineActions}>
                    <TouchableOpacity
                      onPress={() => {
                        syncBoundSmsThreads(account.id).then(() => loadAccount());
                      }}>
                      <Text style={styles.smsLinkAction}>Scan</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => {
                        Alert.alert(
                          'Unbind SMS Thread',
                          `Stop reading "${smsBinding.sender_address}" into "${account.name}"?`,
                          [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Unbind',
                              style: 'destructive',
                              onPress: () => {
                                unbindAccountSmsThread(account.id);
                                syncWatchedSmsSenders();
                                loadAccount();
                              },
                            },
                          ]
                        );
                      }}>
                      <Text style={styles.smsUnbindAction}>Unbind</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {balanceWarning && (
                <View style={styles.warningBox}>
                  <Text style={styles.warningText}>
                    ⚠️ Bank SMS balance ({balanceWarning.currency}{' '}
                    {formatMoney(balanceWarning.sms_balance)}) differs from app balance by{' '}
                    {balanceWarning.diff > 0 ? '+' : ''}
                    {formatMoney(balanceWarning.diff)} {balanceWarning.currency}
                    {balanceWarning.pending_delta && Math.abs(balanceWarning.pending_delta) >= 0.01
                      ? ' (after pending SMS)'
                      : ''}
                  </Text>
                  <View style={styles.warningActions}>
                    <TouchableOpacity
                      style={styles.adjustBtn}
                      onPress={() => {
                        applyOneTapBalanceAdjustment(account.id);
                        loadAccount();
                      }}>
                      <Text style={styles.adjustBtnText}>Adjust in 1 Tap</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.ignoreWarnBtn}
                      onPress={() => {
                        dismissAccountBalanceWarning(account.id);
                        loadAccount();
                      }}>
                      <Text style={styles.ignoreWarnText}>Dismiss</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>

            <Text style={styles.sectionTitle}>
              Transactions ({transactions.length})
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const isIncome = item.type === 'income';
          const isTransfer = item.type === 'transfer';
          const isTransferIn = isTransfer && item.to_account_id === account.id;
          const sign = isIncome || isTransferIn ? '+' : '-';
          const amountColor =
            isIncome || isTransferIn ? '#2E7D32' : isTransfer ? '#1565C0' : '#D32F2F';

          return (
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.txnCard}
              onPress={() => router.push(`/transaction/${item.id}` as any)}>
              <View style={styles.txnLeft}>
                <View style={styles.txnIconBox}>
                  <Text style={styles.txnIcon}>
                    {isTransfer ? '⇄' : item.category_icon || '📦'}
                  </Text>
                </View>
                <View style={styles.txnInfo}>
                  <Text style={styles.txnTitle} numberOfLines={1}>
                    {item.payee ||
                      (isTransfer
                        ? isTransferIn
                          ? `From ${item.account_name || 'Account'}`
                          : `To ${item.to_account_name || 'Account'}`
                        : item.category_name || 'Transaction')}
                  </Text>
                  <Text style={styles.txnSub}>
                    {item.category_name || item.type} • {item.date}
                    {item.time ? ` ${item.time.slice(0, 5)}` : ''}
                  </Text>
                </View>
              </View>

              <View style={styles.txnRight}>
                <Text style={[styles.txnAmount, { color: amountColor }]}>
                  {sign} {item.currency} {formatMoney(Number(item.amount))}
                </Text>
                <Text style={styles.chevron}>›</Text>
              </View>
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <View style={styles.emptyTxns}>
            <Text style={styles.emptyTxnsText}>No transactions in this account yet.</Text>
          </View>
        }
      />

      {/* Keyboard-Safe Edit Account Modal */}
      <KeyboardSheetModal
        visible={editVisible}
        onClose={() => setEditVisible(false)}
        maxHeightRatio={0.86}>
        <Text style={styles.modalTitle}>Edit Account</Text>
        <MagneticModalScrollView>
          <Text style={styles.fieldLabel}>Account Name</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="Account name"
            placeholderTextColor="#ADB5BD"
          />

          <Text style={styles.fieldLabel}>Account Type</Text>
          <View style={styles.typeRow}>
            {ACCOUNT_TYPES.map((t) => (
              <TouchableOpacity
                key={t.type}
                style={[styles.typeChip, type === t.type && styles.typeChipActive]}
                onPress={() => {
                  setType(t.type);
                  setIcon(t.icon);
                }}>
                <Text style={styles.typeChipIcon}>{t.icon}</Text>
                <Text
                  style={[
                    styles.typeChipText,
                    type === t.type && styles.typeChipTextActive,
                  ]}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.fieldLabel}>Initial Balance ({account.currency})</Text>
          <TextInput
            style={styles.input}
            value={initialBalanceStr}
            onChangeText={setInitialBalanceStr}
            onFocus={() => {
              if (isPrefilledZero(initialBalanceStr)) {
                setInitialBalanceStr('');
              }
            }}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor="#ADB5BD"
          />

          <Text style={styles.fieldLabel}>Icon</Text>
          <EmojiPicker value={icon} onChange={setIcon} />

          <Text style={styles.fieldLabel}>Note</Text>
          <TextInput
            style={styles.input}
            value={note}
            onChangeText={setNote}
            placeholder="Optional note"
            placeholderTextColor="#ADB5BD"
          />

          <Text style={styles.currencyHint}>
            Currency ({account.currency}) is fixed per account to preserve transaction history.
          </Text>

          <View style={styles.modalActions}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setEditVisible(false)}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.saveBtn} onPress={handleSaveEdit}>
              <Text style={styles.saveBtnText}>Save</Text>
            </TouchableOpacity>
          </View>
        </MagneticModalScrollView>
      </KeyboardSheetModal>

      <SmsThreadPickerModal
        visible={smsPickerVisible}
        account={account}
        currentBinding={smsBinding}
        onBound={() => loadAccount()}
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
    fontSize: 16,
    color: '#6C757D',
  },
  listContent: {
    padding: 20,
    gap: 10,
  },
  headerWrap: {
    marginBottom: 8,
  },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    marginBottom: 12,
  },
  smsCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 15,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    marginBottom: 18,
    gap: 10,
  },
  smsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  smsTitleCol: {
    flex: 1,
  },
  smsCardTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  smsCardSub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  smsBindBtn: {
    backgroundColor: '#E7F1FF',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  smsBindBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  smsMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F3F5',
    gap: 8,
  },
  smsMetaText: {
    fontSize: 12,
    color: '#495057',
    flex: 1,
  },
  smsInlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  smsLinkAction: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  smsUnbindAction: {
    fontSize: 12,
    fontWeight: '600',
    color: '#C62828',
  },
  warningBox: {
    backgroundColor: '#FFF8E1',
    borderRadius: 12,
    padding: 11,
    borderWidth: 1,
    borderColor: '#FFE082',
    gap: 8,
  },
  warningText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#8D5100',
    lineHeight: 17,
  },
  warningActions: {
    flexDirection: 'row',
    gap: 8,
  },
  adjustBtn: {
    flex: 2,
    backgroundColor: '#F59F00',
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  adjustBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 12,
  },
  ignoreWarnBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FFE082',
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  ignoreWarnText: {
    color: '#6C757D',
    fontWeight: '600',
    fontSize: 12,
  },
  heroTop: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  iconBox: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  heroIcon: {
    fontSize: 26,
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
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  archivedBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#6C757D',
  },
  accountSub: {
    fontSize: 12,
    color: '#6C757D',
    fontWeight: '600',
    marginTop: 2,
  },
  balanceLabel: {
    fontSize: 12,
    color: '#6C757D',
    textTransform: 'uppercase',
    fontWeight: '600',
  },
  balanceValue: {
    fontSize: 32,
    fontWeight: '700',
    color: '#212529',
    marginTop: 2,
  },
  metaStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F3F5',
  },
  metaItem: {
    fontSize: 12,
    color: '#868E96',
  },
  noteBox: {
    marginTop: 10,
    fontSize: 13,
    color: '#495057',
    backgroundColor: '#F8F9FA',
    padding: 10,
    borderRadius: 10,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 16,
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
    fontSize: 14,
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
    fontWeight: '600',
    fontSize: 14,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#212529',
  },
  txnCard: {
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
  txnIconBox: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#F8F9FA',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  txnIcon: {
    fontSize: 19,
  },
  txnInfo: {
    flex: 1,
  },
  txnTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#212529',
  },
  txnSub: {
    fontSize: 12,
    color: '#868E96',
    marginTop: 2,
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
  chevron: {
    fontSize: 20,
    color: '#CED4DA',
    fontWeight: '600',
  },
  emptyTxns: {
    paddingVertical: 36,
    alignItems: 'center',
  },
  emptyTxnsText: {
    fontSize: 14,
    color: '#868E96',
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 12,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6C757D',
    textTransform: 'uppercase',
    marginTop: 12,
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    padding: 12,
    fontSize: 15,
    color: '#212529',
  },
  iconInput: {
    width: 72,
    textAlign: 'center',
    fontSize: 20,
  },
  typeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  typeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#CED4DA',
    backgroundColor: '#FFFFFF',
  },
  typeChipActive: {
    backgroundColor: '#212529',
    borderColor: '#212529',
  },
  typeChipIcon: {
    marginRight: 4,
    fontSize: 12,
  },
  typeChipText: {
    fontSize: 12,
    color: '#495057',
    fontWeight: '500',
  },
  typeChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  currencyHint: {
    fontSize: 12,
    color: '#868E96',
    marginTop: 12,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 22,
    marginBottom: 8,
  },
  cancelBtn: {
    flex: 1,
    backgroundColor: '#E9ECEF',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelBtnText: {
    color: '#495057',
    fontWeight: '600',
    fontSize: 15,
  },
  saveBtn: {
    flex: 2,
    backgroundColor: '#007AFF',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
});
