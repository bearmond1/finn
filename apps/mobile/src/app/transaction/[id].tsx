import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { CategoryTreeModal } from '@/components/category-tree-modal';
import { DateTimePickerModal, DateTimeValue } from '@/components/date-time-picker-modal';
import { AccountPickerModal, FieldEditModal } from '@/components/transaction-edit-modals';
import {
  advanceRecurringDate,
  deleteTransaction,
  filterCategoriesByType,
  getCurrentDateString,
  getDefaultCategory,
  getTransaction,
  listAccounts,
  listCategories,
  updateTransaction,
} from '@/db/repo';
import { Account, Category, Transaction, TransactionType } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { captureCurrentLocationFast } from '@/services/location';
import { formatMoney } from '@/utils/format';

type ActiveFieldModal = 'amount' | 'payee' | 'note' | null;
type AccountPickerMode = 'from' | 'to' | null;

export default function TransactionDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const magnetic = useMagneticScroll();

  const [txn, setTxn] = useState<Transaction | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  const [treeVisible, setTreeVisible] = useState(false);
  const [dateTimeVisible, setDateTimeVisible] = useState(false);
  const [accountPickerMode, setAccountPickerMode] = useState<AccountPickerMode>(null);
  const [activeField, setActiveField] = useState<ActiveFieldModal>(null);
  const [locating, setLocating] = useState(false);

  const loadTxn = useCallback(() => {
    if (!id) return;
    try {
      const record = getTransaction(String(id));
      setTxn(record);
      setAccounts(listAccounts(false));
      setCategories(listCategories(false));
    } catch (e) {
      console.error('Error loading transaction detail:', e);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      loadTxn();
    }, [loadTxn])
  );

  const applyUpdate = useCallback(
    (patch: Parameters<typeof updateTransaction>[1]) => {
      if (!txn) return false;
      try {
        updateTransaction(txn.id, patch);
        loadTxn();
        return true;
      } catch (e: any) {
        Alert.alert('Update Failed', e.message || 'Could not update transaction.');
        return false;
      }
    },
    [txn, loadTxn]
  );

  const handleTypeSwitch = (nextType: TransactionType) => {
    if (!txn || nextType === txn.type) return;

    if (nextType === 'transfer') {
      const sameCurrencyTargets = accounts.filter(
        (a) => a.id !== txn.account_id && a.currency === txn.currency
      );
      if (sameCurrencyTargets.length === 0) {
        Alert.alert(
          'Destination Required',
          `Create another ${txn.currency} account to convert this transaction into a transfer.`
        );
        return;
      }
      applyUpdate({
        type: 'transfer',
        toAccountId: sameCurrencyTargets[0].id,
        categoryId: null,
      });
      return;
    }

    const matchingCats = filterCategoriesByType(categories, nextType);
    const keepCurrent = txn.category_id && matchingCats.some((c) => c.id === txn.category_id);
    const nextCategoryId = keepCurrent
      ? txn.category_id
      : getDefaultCategory(nextType)?.id ?? null;

    applyUpdate({
      type: nextType,
      toAccountId: null,
      categoryId: nextCategoryId,
    });
  };

  const handleSelectAccount = (acc: Account) => {
    if (!txn) return;

    if (accountPickerMode === 'to') {
      applyUpdate({ toAccountId: acc.id });
      return;
    }

    if (txn.type === 'transfer') {
      const currentTarget = accounts.find((a) => a.id === txn.to_account_id);
      const validTarget =
        currentTarget && currentTarget.id !== acc.id && currentTarget.currency === acc.currency
          ? currentTarget
          : accounts.find((a) => a.id !== acc.id && a.currency === acc.currency);

      if (!validTarget) {
        Alert.alert(
          'Currency Mismatch',
          `Transfers require another ${acc.currency} account as destination.`
        );
        return;
      }
      applyUpdate({ accountId: acc.id, toAccountId: validTarget.id });
      return;
    }

    applyUpdate({ accountId: acc.id });
  };

  const handleSelectCategory = (cat: Category) => {
    applyUpdate({ categoryId: cat.id });
  };

  const handleConfirmDateTime = (val: DateTimeValue) => {
    applyUpdate({
      date: val.date,
      time: val.time,
      timezone: val.timezone,
    });
  };

  const handleSaveField = (raw: string) => {
    if (!txn || !activeField) return;
    if (activeField === 'amount') {
      const parsed = parseFloat(raw.replace(',', '.'));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        Alert.alert('Invalid Amount', 'Please enter a valid positive amount.');
        return;
      }
      if (applyUpdate({ amount: parsed })) {
        setActiveField(null);
      }
      return;
    }

    if (activeField === 'payee') {
      if (applyUpdate({ payee: raw.trim() || null })) {
        setActiveField(null);
      }
      return;
    }

    if (activeField === 'note') {
      if (applyUpdate({ note: raw.trim() || null })) {
        setActiveField(null);
      }
    }
  };

  const handleSetCurrentLocation = async () => {
    if (!txn || locating) return;
    setLocating(true);
    try {
      const resolved = await captureCurrentLocationFast();
      if (!resolved) {
        Alert.alert(
          'Location Unavailable',
          'Could not get current GPS coordinates. Check Location permission in Android Settings.'
        );
        return;
      }
      applyUpdate({
        latitude: resolved.latitude,
        longitude: resolved.longitude,
        locationName: resolved.locationName,
      });
    } finally {
      setLocating(false);
    }
  };

  const handleCreateRecurring = () => {
    if (!txn) return;
    const today = getCurrentDateString();
    let nextDate = txn.date || today;
    if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      let guard = 0;
      while (nextDate <= today && guard < 120) {
        nextDate = advanceRecurringDate(nextDate, txn.date, 'monthly', 1);
        guard += 1;
      }
    } else {
      nextDate = today;
    }

    router.push({
      pathname: '/recurring',
      params: {
        prefillOpen: '1',
        prefillNonce: String(Date.now()),
        prefillType: txn.type,
        prefillAmount: String(txn.amount),
        prefillAccountId: txn.account_id,
        prefillToAccountId: txn.to_account_id || '',
        prefillCategoryId: txn.category_id || '',
        prefillPayee: txn.payee || '',
        prefillNote: txn.note || '',
        prefillStartDate: nextDate,
        prefillTime: txn.time || '',
      },
    } as any);
  };

  const handleDelete = () => {
    if (!txn) return;
    Alert.alert('Delete Transaction', 'Delete this transaction?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteTransaction(txn.id);
          router.back();
        },
      },
    ]);
  };

  const pickerAccounts = useMemo(() => {
    if (!txn) return accounts;
    if (accountPickerMode === 'to') {
      return accounts.filter((a) => a.id !== txn.account_id && a.currency === txn.currency);
    }
    return accounts;
  }, [accounts, accountPickerMode, txn]);

  if (!txn) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['bottom']}>
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyText}>Transaction not found.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const isIncome = txn.type === 'income';
  const isTransfer = txn.type === 'transfer';
  const sign = isIncome ? '+' : isTransfer ? '⇄' : '-';
  const amountColor = isIncome ? '#2E7D32' : isTransfer ? '#1565C0' : '#D32F2F';

  let parsedTags: string[] = [];
  try {
    parsedTags = txn.tags ? JSON.parse(txn.tags) : [];
  } catch {
    parsedTags = [];
  }

  const hasCoords = txn.latitude != null && txn.longitude != null;

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}>
        <ScrollView
          ref={magnetic.scrollRef}
          {...magnetic.scrollProps}
          contentContainerStyle={[
            styles.container,
            { paddingBottom: magnetic.spacerHeight },
          ]}
          keyboardShouldPersistTaps="handled">
          {/* Hero Card — directly interactive */}
          <View style={styles.heroCard}>
            <TouchableOpacity
              activeOpacity={isTransfer ? 1 : 0.7}
              disabled={isTransfer}
              style={styles.heroIconBox}
              onPress={() => setTreeVisible(true)}>
              <Text style={styles.heroIcon}>
                {isTransfer ? '⇄' : txn.category_icon || '📦'}
              </Text>
            </TouchableOpacity>

            {/* Tap to switch type */}
            <View style={styles.typeSwitcher}>
              {(['expense', 'income', 'transfer'] as TransactionType[]).map((t) => (
                <TouchableOpacity
                  key={t}
                  style={[styles.typeChip, txn.type === t && styles.typeChipActive]}
                  onPress={() => handleTypeSwitch(t)}>
                  <Text
                    style={[
                      styles.typeChipText,
                      txn.type === t && styles.typeChipTextActive,
                    ]}>
                    {t.toUpperCase()}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {/* Tap amount to edit */}
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.heroAmountBtn}
              onPress={() => setActiveField('amount')}>
              <Text style={[styles.heroAmount, { color: amountColor }]}>
                {sign} {txn.currency} {formatMoney(Number(txn.amount))}
              </Text>
              <Text style={styles.tapHint}>Tap amount to edit</Text>
            </TouchableOpacity>

            <Text style={styles.heroSubtitle}>
              {txn.payee || txn.category_name || txn.type}
            </Text>
          </View>

          {/* Direct Tap-to-Edit Details Card */}
          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>Details</Text>
              <Text style={styles.cardHint}>Tap any field to edit</Text>
            </View>

            {/* Account */}
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.detailRow}
              onPress={() => setAccountPickerMode('from')}>
              <Text style={styles.detailLabel}>
                {isTransfer ? 'From Account' : 'Account'}
              </Text>
              <View style={styles.valueWithChevron}>
                <Text style={styles.editableValue}>
                  {txn.account_name || txn.account_id}
                </Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
            </TouchableOpacity>

            {/* To Account (Transfer) */}
            {isTransfer && (
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.detailRow}
                onPress={() => setAccountPickerMode('to')}>
                <Text style={styles.detailLabel}>To Account</Text>
                <View style={styles.valueWithChevron}>
                  <Text style={styles.editableValue}>
                    {txn.to_account_name || txn.to_account_id || 'Select account'}
                  </Text>
                  <Text style={styles.rowChevron}>›</Text>
                </View>
              </TouchableOpacity>
            )}

            {/* Category */}
            {!isTransfer && (
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.detailRow}
                onPress={() => setTreeVisible(true)}>
                <Text style={styles.detailLabel}>Category</Text>
                <View style={styles.valueWithChevron}>
                  <Text style={styles.editableValue}>
                    {txn.category_icon ? `${txn.category_icon} ` : ''}
                    {txn.category_path || txn.category_name || 'Choose category'}
                  </Text>
                  <Text style={styles.rowChevron}>›</Text>
                </View>
              </TouchableOpacity>
            )}

            {/* Date & Time */}
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.detailRow}
              onPress={() => setDateTimeVisible(true)}>
              <Text style={styles.detailLabel}>Date & Time</Text>
              <View style={styles.valueWithChevron}>
                <Text style={styles.editableValue}>
                  {txn.date}
                  {txn.time ? ` ${txn.time.slice(0, 5)}` : ''}
                  {txn.timezone ? ` (${txn.timezone})` : ''}
                </Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
            </TouchableOpacity>

            {/* Payee */}
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.detailRow}
              onPress={() => setActiveField('payee')}>
              <Text style={styles.detailLabel}>Payee</Text>
              <View style={styles.valueWithChevron}>
                <Text style={txn.payee ? styles.editableValue : styles.placeholderValue}>
                  {txn.payee || 'Add payee'}
                </Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
            </TouchableOpacity>

            {/* Note */}
            <TouchableOpacity
              activeOpacity={0.7}
              style={styles.detailBlock}
              onPress={() => setActiveField('note')}>
              <View style={styles.noteHeaderRow}>
                <Text style={styles.detailLabel}>Note</Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
              <Text style={txn.note ? styles.noteText : styles.placeholderNote}>
                {txn.note || 'Add a note...'}
              </Text>
            </TouchableOpacity>

            {/* Currency (Derived from Account) */}
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Currency</Text>
              <Text style={styles.detailValue}>{txn.currency}</Text>
            </View>

            {parsedTags.length > 0 && (
              <View style={styles.detailRow}>
                <Text style={styles.detailLabel}>Tags</Text>
                <Text style={styles.detailValue}>{parsedTags.join(', ')}</Text>
              </View>
            )}

            {txn.recurring_id && (
              <TouchableOpacity
                style={styles.detailRow}
                onPress={() => router.push('/recurring' as any)}>
                <Text style={styles.detailLabel}>Schedule</Text>
                <View style={styles.valueWithChevron}>
                  <Text style={styles.editableValue}>↻ Recurring rule</Text>
                  <Text style={styles.rowChevron}>›</Text>
                </View>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={styles.detailRow}
              onPress={() => {
                if (hasCoords || txn.location_name) {
                  router.push(
                    hasCoords
                      ? ({
                          pathname: '/map',
                          params: {
                            lat: String(txn.latitude),
                            lon: String(txn.longitude),
                          },
                        } as any)
                      : ('/map' as any)
                  );
                } else {
                  handleSetCurrentLocation();
                }
              }}>
              <Text style={styles.detailLabel}>Location</Text>
              {hasCoords || txn.location_name ? (
                <Text style={styles.detailLinkValue}>
                  {txn.location_name ? `${txn.location_name}\n` : ''}
                  {hasCoords
                    ? `${Number(txn.latitude).toFixed(5)}, ${Number(txn.longitude).toFixed(5)} ›`
                    : 'Open Map ›'}
                </Text>
              ) : (
                <View style={styles.valueWithChevron}>
                  <Text style={styles.placeholderValue}>
                    {locating ? 'Getting GPS...' : 'Not recorded • Set current'}
                  </Text>
                  <Text style={styles.rowChevron}>›</Text>
                </View>
              )}
            </TouchableOpacity>

            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>Unix Time</Text>
              <Text style={styles.monoValue}>{txn.timestamp_unix}</Text>
            </View>

            <View style={[styles.detailRow, styles.lastRow]}>
              <Text style={styles.detailLabel}>Record ID</Text>
              <Text style={styles.monoValue}>{txn.id.slice(0, 8)}…</Text>
            </View>
          </View>

          {/* Create Recurring Payment Action */}
          <TouchableOpacity style={styles.recurringBtn} onPress={handleCreateRecurring}>
            <Text style={styles.recurringBtnText}>↻ Create Recurring Payment</Text>
          </TouchableOpacity>

          {/* Delete Action */}
          <TouchableOpacity style={styles.deleteBtn} onPress={handleDelete}>
            <Text style={styles.deleteBtnText}>Delete Transaction</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>

      <CategoryTreeModal
        visible={treeVisible}
        categories={categories}
        type={txn.type}
        selectedCategoryId={txn.category_id}
        onSelect={handleSelectCategory}
        onClose={() => setTreeVisible(false)}
        onManage={() => router.push('/categories' as any)}
      />

      <DateTimePickerModal
        visible={dateTimeVisible}
        date={txn.date}
        time={txn.time}
        timezone={txn.timezone}
        title="Edit Date & Time"
        onConfirm={handleConfirmDateTime}
        onClose={() => setDateTimeVisible(false)}
      />

      <AccountPickerModal
        visible={accountPickerMode !== null}
        title={accountPickerMode === 'to' ? 'Destination Account' : 'Select Account'}
        accounts={pickerAccounts}
        selectedAccountId={accountPickerMode === 'to' ? txn.to_account_id : txn.account_id}
        onSelect={handleSelectAccount}
        onOpenAccount={(accId) => router.push(`/account/${accId}` as any)}
        onClose={() => setAccountPickerMode(null)}
      />

      <FieldEditModal
        visible={activeField !== null}
        title={
          activeField === 'amount'
            ? 'Edit Amount'
            : activeField === 'payee'
              ? 'Edit Payee'
              : 'Edit Note'
        }
        initialValue={
          activeField === 'amount'
            ? String(txn.amount)
            : activeField === 'payee'
              ? txn.payee || ''
              : txn.note || ''
        }
        placeholder={
          activeField === 'amount'
            ? '0.00'
            : activeField === 'payee'
              ? 'Payee / Merchant'
              : 'Optional note...'
        }
        prefix={activeField === 'amount' ? txn.currency : undefined}
        keyboardType={activeField === 'amount' ? 'decimal-pad' : 'default'}
        multiline={activeField === 'note'}
        allowClear={activeField === 'payee' || activeField === 'note'}
        onSave={handleSaveField}
        onClose={() => setActiveField(null)}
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
  container: {
    padding: 20,
    gap: 16,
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
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 22,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  heroIconBox: {
    width: 60,
    height: 60,
    borderRadius: 18,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  heroIcon: {
    fontSize: 30,
  },
  typeSwitcher: {
    flexDirection: 'row',
    backgroundColor: '#F1F3F5',
    borderRadius: 10,
    padding: 3,
    marginBottom: 12,
    gap: 4,
  },
  typeChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
  },
  typeChipActive: {
    backgroundColor: '#FFFFFF',
  },
  typeChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#6C757D',
    letterSpacing: 0.5,
  },
  typeChipTextActive: {
    color: '#212529',
    fontWeight: '700',
  },
  heroAmountBtn: {
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  heroAmount: {
    fontSize: 34,
    fontWeight: '700',
  },
  tapHint: {
    fontSize: 11,
    color: '#ADB5BD',
    marginTop: 2,
  },
  heroSubtitle: {
    fontSize: 15,
    color: '#6C757D',
    marginTop: 6,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
  },
  cardHint: {
    fontSize: 12,
    color: '#868E96',
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F3F5',
    gap: 12,
  },
  lastRow: {
    borderBottomWidth: 0,
    paddingBottom: 2,
  },
  detailBlock: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F3F5',
  },
  noteHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  detailLabel: {
    fontSize: 13,
    color: '#6C757D',
  },
  valueWithChevron: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexShrink: 1,
    gap: 6,
  },
  editableValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#007AFF',
    textAlign: 'right',
    flexShrink: 1,
  },
  placeholderValue: {
    fontSize: 14,
    fontWeight: '500',
    color: '#ADB5BD',
    textAlign: 'right',
  },
  rowChevron: {
    fontSize: 19,
    color: '#ADB5BD',
    fontWeight: '600',
  },
  detailValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
    textAlign: 'right',
    flexShrink: 1,
  },
  detailLinkValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#007AFF',
    textAlign: 'right',
    flexShrink: 1,
  },
  monoValue: {
    fontSize: 13,
    fontWeight: '500',
    color: '#495057',
  },
  noteText: {
    fontSize: 14,
    color: '#212529',
    marginTop: 6,
    lineHeight: 20,
  },
  placeholderNote: {
    fontSize: 14,
    color: '#ADB5BD',
    marginTop: 6,
  },
  recurringBtn: {
    backgroundColor: '#E7F1FF',
    borderWidth: 1,
    borderColor: '#B6D4FE',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  recurringBtnText: {
    color: '#007AFF',
    fontWeight: '700',
    fontSize: 15,
  },
  deleteBtn: {
    backgroundColor: '#FFEBEE',
    borderWidth: 1,
    borderColor: '#FFCDD2',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  deleteBtnText: {
    color: '#C62828',
    fontWeight: '700',
    fontSize: 15,
  },
});
