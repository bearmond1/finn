import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { CategoryTreeModal } from '@/components/category-tree-modal';
import { CurrencyPickerModal } from '@/components/currency-picker-modal';
import { DateTimePickerModal, type DateTimeValue } from '@/components/date-time-picker-modal';
import { AccountPickerModal, FieldEditModal } from '@/components/transaction-edit-modals';
import { DetailRow } from '@/components/ui/detail-row';
import { TypeSwitcher } from '@/components/ui/type-switcher';
import {
  advanceRecurringDate,
  deleteTransaction,
  filterCategoriesByType,
  getCurrentDateString,
  getDefaultCategory,
  getTransaction,
  listAccounts,
  listCategories,
  restoreTransaction,
  updateTransaction,
} from '@/db/repo';
import type { Account, Category, Transaction, TransactionType } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { formatExchangeRate, isCrossCurrency } from '@/services/fx-math';
import { captureCurrentLocationFast, useLocationSnapshot } from '@/services/location';
import { isValidYmd } from '@/utils/datetime';
import { getErrorMessage, isStringArray, safeJsonParse } from '@/utils/errors';
import { formatMoney } from '@/utils/format';
import { notifyDataChanged, showToast } from '@/utils/toast';
import { getTransactionAppearance } from '@/utils/transaction-display';

type ActiveFieldModal = 'amount' | 'exchange_rate' | 'converted_amount' | 'payee' | 'note' | null;
type AccountPickerMode = 'from' | 'to' | null;

export default function TransactionDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const loc = useLocationSnapshot();
  const magnetic = useMagneticScroll();
  const mountedRef = useRef(true);

  const [txn, setTxn] = useState<Transaction | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  const [treeVisible, setTreeVisible] = useState(false);
  const [dateTimeVisible, setDateTimeVisible] = useState(false);
  const [currencyModalVisible, setCurrencyModalVisible] = useState(false);
  const [accountPickerMode, setAccountPickerMode] = useState<AccountPickerMode>(null);
  const [activeField, setActiveField] = useState<ActiveFieldModal>(null);
  const [locating, setLocating] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadTxn = useCallback(() => {
    if (!id) return;
    try {
      setTxn(getTransaction(String(id)));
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
      } catch (e: unknown) {
        Alert.alert('Update Failed', getErrorMessage(e, 'Could not update transaction.'));
        return false;
      }
    },
    [txn, loadTxn]
  );

  const resolvedAccountCurrency = useMemo(() => {
    if (!txn) return '';
    return (
      txn.account_currency ||
      accounts.find((a) => a.id === txn.account_id)?.currency ||
      txn.currency
    );
  }, [txn, accounts]);

  const handleTypeSwitch = (nextType: TransactionType) => {
    if (!txn || nextType === txn.type) return;

    if (nextType === 'transfer') {
      const sameCurrencyTargets = accounts.filter(
        (a) => a.id !== txn.account_id && a.currency === resolvedAccountCurrency
      );
      if (sameCurrencyTargets.length === 0) {
        Alert.alert(
          'Destination Required',
          `Create another ${resolvedAccountCurrency} account to convert this transaction into a transfer.`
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

  const handleSaveField = (raw: string) => {
    if (!txn || !activeField) return;
    if (activeField === 'amount') {
      const parsed = parseFloat(raw.replace(',', '.'));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        Alert.alert('Invalid Amount', 'Please enter a valid positive amount.');
        return;
      }
      if (applyUpdate({ amount: parsed })) setActiveField(null);
      return;
    }
    if (activeField === 'exchange_rate') {
      const parsed = parseFloat(raw.replace(',', '.'));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        Alert.alert('Invalid Rate', 'Please enter a valid positive conversion rate.');
        return;
      }
      if (applyUpdate({ exchangeRate: parsed })) setActiveField(null);
      return;
    }
    if (activeField === 'converted_amount') {
      const parsed = parseFloat(raw.replace(',', '.'));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        Alert.alert('Invalid Converted Amount', 'Please enter a valid positive converted amount.');
        return;
      }
      if (applyUpdate({ convertedAmount: parsed })) setActiveField(null);
      return;
    }
    if (activeField === 'payee') {
      if (applyUpdate({ payee: raw.trim() || null })) setActiveField(null);
      return;
    }
    if (activeField === 'note') {
      if (applyUpdate({ note: raw.trim() || null })) setActiveField(null);
    }
  };

  const handleSetCurrentLocation = async () => {
    if (!txn || locating) return;
    setLocating(true);
    try {
      const resolved = await captureCurrentLocationFast();
      if (!mountedRef.current) return;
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
      if (mountedRef.current) setLocating(false);
    }
  };

  const handleCreateRecurring = () => {
    if (!txn) return;
    const today = getCurrentDateString();
    let nextDate = txn.date || today;
    if (isValidYmd(nextDate)) {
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
        prefillAmount: String(txn.converted_amount || txn.amount),
        prefillAccountId: txn.account_id,
        prefillToAccountId: txn.to_account_id || '',
        prefillCategoryId: txn.category_id || '',
        prefillPayee: txn.payee || '',
        prefillNote: txn.note || '',
        prefillStartDate: nextDate,
        prefillTime: txn.time || '',
        prefillSourceTransactionId: txn.id,
      },
    });
  };

  const handleDelete = () => {
    if (!txn) return;
    Alert.alert('Delete Transaction', 'Delete this transaction?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          const deletedId = txn.id;
          deleteTransaction(deletedId);
          notifyDataChanged();
          showToast({
            message: 'Transaction deleted',
            tone: 'danger',
            actionLabel: 'Undo',
            onAction: () => {
              restoreTransaction(deletedId);
              notifyDataChanged();
            },
          });
          router.back();
        },
      },
    ]);
  };

  const pickerAccounts = useMemo(() => {
    if (!txn) return accounts;
    if (accountPickerMode === 'to') {
      return accounts.filter((a) => a.id !== txn.account_id && a.currency === resolvedAccountCurrency);
    }
    return accounts;
  }, [accounts, accountPickerMode, txn, resolvedAccountCurrency]);

  if (!txn) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['bottom']}>
        <View style={styles.emptyWrap}>
          <Text style={styles.emptyText}>Transaction not found.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const isTransfer = txn.type === 'transfer';
  const isForeign = !isTransfer && isCrossCurrency(txn.currency, resolvedAccountCurrency);
  const appearance = getTransactionAppearance(txn.type, {
    categoryIcon: txn.category_icon || '📦',
  });
  const sign = isTransfer ? '⇄' : appearance.sign;
  const parsedTags = safeJsonParse<string[]>(txn.tags, [], isStringArray);
  const hasCoords = txn.latitude != null && txn.longitude != null;

  const locationValue =
    hasCoords || txn.location_name
      ? `${txn.location_name ? `${txn.location_name}\n` : ''}${
          hasCoords
            ? `${Number(txn.latitude).toFixed(5)}, ${Number(txn.longitude).toFixed(5)} ›`
            : 'Open Map ›'
        }`
      : locating
        ? 'Getting GPS...'
        : 'Not recorded • Set current';

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}>
        <ScrollView
          ref={magnetic.scrollRef}
          {...magnetic.scrollProps}
          contentContainerStyle={[
            styles.container,
            { paddingBottom: magnetic.spacerHeight },
          ]}
          keyboardShouldPersistTaps="handled">
          <View style={styles.heroCard}>
            <Pressable
              disabled={isTransfer}
              style={styles.heroIconBox}
              onPress={() => setTreeVisible(true)}>
              <Text style={styles.heroIcon}>
                {isTransfer ? '⇄' : txn.category_icon || '📦'}
              </Text>
            </Pressable>

            <View style={styles.switcherWrap}>
              <TypeSwitcher value={txn.type} onChange={handleTypeSwitch} />
            </View>

            <Pressable style={styles.heroAmountBtn} onPress={() => setActiveField('amount')}>
              <Text style={[styles.heroAmount, { color: appearance.amountColor }]}>
                {sign} {txn.currency} {formatMoney(Number(txn.amount))}
              </Text>
              {isForeign ? (
                <Text style={styles.heroConverted}>
                  = {resolvedAccountCurrency} {formatMoney(Number(txn.converted_amount))} • 1{' '}
                  {txn.currency} = {formatExchangeRate(Number(txn.exchange_rate))}{' '}
                  {resolvedAccountCurrency}
                </Text>
              ) : null}
              <Text style={styles.tapHint}>Tap amount to edit</Text>
            </Pressable>

            <Text style={styles.heroSubtitle}>{txn.payee || txn.category_name || txn.type}</Text>
          </View>

          <View style={styles.card}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardTitle}>Details</Text>
              <Text style={styles.cardHint}>Tap any field to edit</Text>
            </View>

            <DetailRow
              label={isTransfer ? 'From Account' : 'Account'}
              value={txn.account_name || txn.account_id}
              onPress={() => setAccountPickerMode('from')}
            />

            {isTransfer ? (
              <DetailRow
                label="To Account"
                value={txn.to_account_name || txn.to_account_id || 'Select account'}
                onPress={() => setAccountPickerMode('to')}
              />
            ) : (
              <DetailRow
                label="Category"
                value={`${txn.category_icon ? `${txn.category_icon} ` : ''}${txn.category_path || txn.category_name || 'Choose category'}`}
                onPress={() => setTreeVisible(true)}
              />
            )}

            <DetailRow
              label="Date & Time"
              value={`${txn.date}${txn.time ? ` ${txn.time.slice(0, 5)}` : ''}${txn.timezone ? ` (${txn.timezone})` : ''}`}
              onPress={() => setDateTimeVisible(true)}
            />

            <DetailRow
              label="Payee"
              value={txn.payee || 'Add payee'}
              placeholder={!txn.payee}
              onPress={() => setActiveField('payee')}
            />

            <Pressable style={styles.noteBlock} onPress={() => setActiveField('note')}>
              <View style={styles.noteHeaderRow}>
                <Text style={styles.noteLabel}>Note</Text>
                <Text style={styles.rowChevron}>›</Text>
              </View>
              <Text style={txn.note ? styles.noteText : styles.placeholderNote}>
                {txn.note || 'Add a note...'}
              </Text>
            </Pressable>

            <DetailRow
              label="Currency"
              value={txn.currency}
              onPress={isTransfer ? undefined : () => setCurrencyModalVisible(true)}
            />

            {isForeign ? (
              <>
                <DetailRow
                  label="Conversion Rate"
                  value={`1 ${txn.currency} = ${formatExchangeRate(Number(txn.exchange_rate))} ${resolvedAccountCurrency}`}
                  onPress={() => setActiveField('exchange_rate')}
                />
                <DetailRow
                  label={`Converted (${resolvedAccountCurrency})`}
                  value={`${resolvedAccountCurrency} ${formatMoney(Number(txn.converted_amount))}`}
                  onPress={() => setActiveField('converted_amount')}
                />
              </>
            ) : null}

            {parsedTags.length > 0 ? (
              <DetailRow label="Tags" value={parsedTags.join(', ')} />
            ) : null}

            {txn.recurring_id ? (
              <DetailRow
                label="Schedule"
                value="↻ Recurring rule"
                onPress={() => router.push('/recurring')}
              />
            ) : null}

            <DetailRow
              label="Location"
              value={locationValue}
              link={hasCoords || Boolean(txn.location_name)}
              placeholder={!hasCoords && !txn.location_name}
              onPress={() => {
                if (hasCoords) {
                  router.push({
                    pathname: '/map',
                    params: { lat: String(txn.latitude), lon: String(txn.longitude) },
                  });
                } else if (txn.location_name) {
                  router.push('/map');
                } else {
                  handleSetCurrentLocation();
                }
              }}
            />

            <DetailRow label="Unix Time" value={String(txn.timestamp_unix)} mono />
            <DetailRow label="Record ID" value={`${txn.id.slice(0, 8)}…`} mono last />
          </View>

          <Pressable style={styles.recurringBtn} onPress={handleCreateRecurring}>
            <Text style={styles.recurringBtnText}>↻ Create Recurring Payment</Text>
          </Pressable>

          <Pressable style={styles.deleteBtn} onPress={handleDelete}>
            <Text style={styles.deleteBtnText}>Delete Transaction</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>

      <CategoryTreeModal
        visible={treeVisible}
        categories={categories}
        type={txn.type}
        selectedCategoryId={txn.category_id}
        onSelect={(cat: Category) => applyUpdate({ categoryId: cat.id })}
        onClose={() => setTreeVisible(false)}
        onManage={() => router.push('/(tabs)/categories')}
      />

      <DateTimePickerModal
        visible={dateTimeVisible}
        date={txn.date}
        time={txn.time}
        timezone={txn.timezone}
        title="Edit Date & Time"
        onConfirm={(val: DateTimeValue) =>
          applyUpdate({ date: val.date, time: val.time, timezone: val.timezone })
        }
        onClose={() => setDateTimeVisible(false)}
      />

      <AccountPickerModal
        visible={accountPickerMode !== null}
        title={accountPickerMode === 'to' ? 'Destination Account' : 'Select Account'}
        accounts={pickerAccounts}
        selectedAccountId={accountPickerMode === 'to' ? txn.to_account_id : txn.account_id}
        onSelect={handleSelectAccount}
        onOpenAccount={(accId) =>
          router.push({ pathname: '/account/[id]', params: { id: accId } })
        }
        onClose={() => setAccountPickerMode(null)}
      />

      <FieldEditModal
        visible={activeField !== null}
        title={
          activeField === 'amount'
            ? 'Edit Amount'
            : activeField === 'exchange_rate'
              ? `Conversion Rate (1 ${txn.currency} → ${resolvedAccountCurrency})`
              : activeField === 'converted_amount'
                ? `Converted Amount (${resolvedAccountCurrency})`
                : activeField === 'payee'
                  ? 'Edit Payee'
                  : 'Edit Note'
        }
        initialValue={
          activeField === 'amount'
            ? String(txn.amount)
            : activeField === 'exchange_rate'
              ? formatExchangeRate(Number(txn.exchange_rate))
              : activeField === 'converted_amount'
                ? String(txn.converted_amount)
                : activeField === 'payee'
                  ? txn.payee || ''
                  : txn.note || ''
        }
        prefix={
          activeField === 'amount'
            ? txn.currency
            : activeField === 'converted_amount'
              ? resolvedAccountCurrency
              : activeField === 'exchange_rate'
                ? `1 ${txn.currency} =`
                : undefined
        }
        keyboardType={
          activeField === 'amount' ||
          activeField === 'exchange_rate' ||
          activeField === 'converted_amount'
            ? 'decimal-pad'
            : 'default'
        }
        multiline={activeField === 'note'}
        allowClear={activeField === 'payee' || activeField === 'note'}
        placeholder={
          activeField === 'amount'
            ? '0.00'
            : activeField === 'exchange_rate'
              ? 'e.g. 2.72'
              : activeField === 'converted_amount'
                ? '0.00'
                : activeField === 'payee'
                  ? 'Enter payee or merchant'
                  : 'Add a note...'
        }
        onSave={handleSaveField}
        onClose={() => setActiveField(null)}
      />

      <CurrencyPickerModal
        visible={currencyModalVisible}
        selectedCurrency={txn.currency}
        existingCurrencies={accounts.map((a) => a.currency)}
        isoCountryCode={loc.isoCountryCode}
        title="Transaction Currency"
        onSelect={(code) => applyUpdate({ currency: code })}
        onClose={() => setCurrencyModalVisible(false)}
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
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontSize: 15,
    color: '#6C757D',
  },
  container: {
    padding: 20,
  },
  heroCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    alignItems: 'center',
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  heroIconBox: {
    width: 58,
    height: 58,
    borderRadius: 18,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  heroIcon: {
    fontSize: 28,
  },
  switcherWrap: {
    width: '100%',
  },
  heroAmountBtn: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  heroAmount: {
    fontSize: 30,
    fontWeight: '800',
  },
  heroConverted: {
    fontSize: 13,
    fontWeight: '700',
    color: '#007AFF',
    marginTop: 4,
  },
  tapHint: {
    fontSize: 11,
    color: '#868E96',
    marginTop: 2,
  },
  heroSubtitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#495057',
    marginTop: 6,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F3F5',
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#212529',
  },
  cardHint: {
    fontSize: 12,
    color: '#868E96',
  },
  noteBlock: {
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F3F5',
  },
  noteHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  noteLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6C757D',
  },
  rowChevron: {
    fontSize: 18,
    color: '#ADB5BD',
  },
  noteText: {
    fontSize: 14,
    color: '#212529',
    lineHeight: 20,
  },
  placeholderNote: {
    fontSize: 14,
    color: '#ADB5BD',
  },
  recurringBtn: {
    backgroundColor: '#E7F1FF',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  recurringBtnText: {
    color: '#007AFF',
    fontWeight: '700',
    fontSize: 15,
  },
  deleteBtn: {
    backgroundColor: '#FFEBEE',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  deleteBtnText: {
    color: '#D32F2F',
    fontWeight: '700',
    fontSize: 15,
  },
});
