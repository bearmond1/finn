import React, { useCallback, useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';

import { CurrencyPickerModal } from '@/components/currency-picker-modal';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import { SmsThreadPickerModal } from '@/components/sms-thread-picker-modal';
import { CURRENCY_BY_CODE, deduceSuggestedCurrencies } from '@/constants/currencies';
import { createAccount, listAccounts, listSmsBindings } from '@/db/repo';
import { Account, AccountSmsBinding, AccountType } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { useLocationSnapshot } from '@/services/location';
import { formatMoney, isPrefilledZero } from '@/utils/format';

const ACCOUNT_TYPES: { type: AccountType; label: string; icon: string }[] = [
  { type: 'checking', label: 'Checking', icon: '💳' },
  { type: 'savings', label: 'Savings', icon: '🏦' },
  { type: 'credit', label: 'Credit Card', icon: '💳' },
  { type: 'cash', label: 'Cash Wallet', icon: '💵' },
  { type: 'investment', label: 'Investment', icon: '📈' },
];

export default function AccountsScreen() {
  const loc = useLocationSnapshot();
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [bindingsByAccount, setBindingsByAccount] = useState<Record<string, AccountSmsBinding>>({});
  const [smsTargetAccount, setSmsTargetAccount] = useState<Account | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [currencyPickerVisible, setCurrencyPickerVisible] = useState(false);

  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('checking');
  const [currency, setCurrency] = useState('USD');
  const [initialBalanceStr, setInitialBalanceStr] = useState('0');
  const [note, setNote] = useState('');

  const loadAccounts = useCallback(() => {
    try {
      const accs = listAccounts(true);
      setAccounts(accs);
      const map: Record<string, AccountSmsBinding> = {};
      for (const b of listSmsBindings()) {
        map[b.account_id] = b;
      }
      setBindingsByAccount(map);
    } catch (e) {
      console.error('Error loading accounts:', e);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadAccounts();
    }, [loadAccounts])
  );

  const existingCurrencies = useMemo(
    () => accounts.map((a) => a.currency),
    [accounts]
  );

  const openNewAccountModal = () => {
    const suggested = deduceSuggestedCurrencies({
      existingCurrencies,
      isoCountryCode: loc.isoCountryCode,
    });
    setCurrency(suggested[0]?.currency.code || 'USD');
    setName('');
    setType('checking');
    setInitialBalanceStr('0');
    setNote('');
    setModalVisible(true);
  };

  const handleCreate = () => {
    if (!name.trim()) {
      Alert.alert('Validation Error', 'Account name is required.');
      return;
    }
    const curr = currency.trim().toUpperCase();
    if (curr.length !== 3) {
      Alert.alert('Validation Error', 'Choose a valid currency.');
      return;
    }
    const trimmedBal = initialBalanceStr.trim();
    const initialBal = trimmedBal === '' ? 0 : parseFloat(trimmedBal.replace(',', '.'));
    if (!Number.isFinite(initialBal)) {
      Alert.alert('Validation Error', 'Invalid initial balance.');
      return;
    }

    const typeObj = ACCOUNT_TYPES.find((t) => t.type === type);

    try {
      createAccount({
        name: name.trim(),
        type,
        currency: curr,
        initial_balance: initialBal,
        icon: typeObj?.icon || '💳',
        note: note.trim() || undefined,
      });

      setModalVisible(false);
      loadAccounts();
    } catch (e: any) {
      Alert.alert('Error Creating Account', e.message || 'Unknown error');
    }
  };

  const selectedCurrencyInfo = CURRENCY_BY_CODE[currency];

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <Text style={styles.title}>Accounts</Text>
          <TouchableOpacity style={styles.addBtn} onPress={openNewAccountModal}>
            <Text style={styles.addBtnText}>+ Add Account</Text>
          </TouchableOpacity>
        </View>

        {/* Account List (no initial balance shown here) */}
        <FlatList
          ref={magnetic.scrollRef}
          {...magnetic.scrollProps}
          data={accounts}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: magnetic.spacerHeight },
          ]}
          renderItem={({ item }) => {
            const boundSms = bindingsByAccount[item.id];
            return (
              <TouchableOpacity
                activeOpacity={0.7}
                style={[styles.accountCard, item.archived && styles.accountCardArchived]}
                onPress={() => router.push(`/account/${item.id}` as any)}>
                <View style={styles.cardLeft}>
                  <View style={styles.accountIconBox}>
                    <Text style={styles.accountIcon}>{item.icon || '💳'}</Text>
                  </View>
                  <View style={styles.cardInfo}>
                    <View style={styles.nameRow}>
                      <Text style={styles.accountName} numberOfLines={1}>
                        {item.name}
                      </Text>
                      {item.archived && (
                        <View style={styles.archivedBadge}>
                          <Text style={styles.archivedBadgeText}>Archived</Text>
                        </View>
                      )}
                    </View>
                    <Text style={styles.accountType}>
                      {item.type.toUpperCase()} • {item.currency}
                    </Text>
                    {!item.archived && (
                      <TouchableOpacity
                        style={[styles.smsChip, boundSms && styles.smsChipBound]}
                        onPress={(e) => {
                          e.stopPropagation();
                          setSmsTargetAccount(item);
                        }}>
                        <Text style={[styles.smsChipText, boundSms && styles.smsChipTextBound]}>
                          {boundSms ? `💬 ${boundSms.sender_address}` : '💬 Bind SMS thread'}
                        </Text>
                      </TouchableOpacity>
                    )}
                    {item.note && (
                      <Text style={styles.accountNote} numberOfLines={1}>
                        {item.note}
                      </Text>
                    )}
                  </View>
                </View>

                <View style={styles.cardRightWrap}>
                  <Text style={styles.balanceText}>
                    {item.currency} {formatMoney(item.balance || 0)}
                  </Text>
                  <Text style={styles.chevron}>›</Text>
                </View>
              </TouchableOpacity>
            );
          }}
        />

        {/* Keyboard-Safe Create Account Modal — Extended Single-Screen Height */}
        <KeyboardSheetModal
          visible={modalVisible}
          onClose={() => setModalVisible(false)}
          maxHeightRatio={0.95}
          fillHeight
          sheetStyle={styles.createAccountSheet}>
          <View style={styles.modalHeaderRow}>
            <Text style={styles.modalTitle}>New Account</Text>
            <TouchableOpacity
              onPress={() => setModalVisible(false)}
              style={styles.headerCloseBtn}>
              <Text style={styles.headerCloseText}>Close</Text>
            </TouchableOpacity>
          </View>

          <MagneticModalScrollView contentContainerStyle={styles.createFormContent}>
            <View style={styles.formFieldsGroup}>
              <Text style={styles.fieldLabelFirst}>Account Name</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Chase Sapphire, Cash, Revolut"
                placeholderTextColor="#ADB5BD"
                value={name}
                onChangeText={setName}
              />

              <Text style={styles.fieldLabel}>Account Type</Text>
              <View style={styles.typeRow}>
                {ACCOUNT_TYPES.map((t) => (
                  <TouchableOpacity
                    key={t.type}
                    style={[styles.typeChip, type === t.type && styles.typeChipActive]}
                    onPress={() => setType(t.type)}>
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

              <View style={styles.twoColumn}>
                <View style={styles.col}>
                  <Text style={styles.fieldLabel}>Currency</Text>
                  <TouchableOpacity
                    style={styles.currencySelector}
                    onPress={() => setCurrencyPickerVisible(true)}>
                    <View style={styles.currencySelectorLeft}>
                      <Text style={styles.currencySelectorCode}>{currency}</Text>
                      <Text style={styles.currencySelectorName} numberOfLines={1}>
                        {selectedCurrencyInfo ? selectedCurrencyInfo.name : 'Select'}
                      </Text>
                    </View>
                    <Text style={styles.currencySelectorArrow}>▾</Text>
                  </TouchableOpacity>
                </View>

                <View style={styles.col}>
                  <Text style={styles.fieldLabel}>Initial Balance</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="0.00"
                    placeholderTextColor="#ADB5BD"
                    value={initialBalanceStr}
                    onChangeText={setInitialBalanceStr}
                    onFocus={() => {
                      if (isPrefilledZero(initialBalanceStr)) {
                        setInitialBalanceStr('');
                      }
                    }}
                    keyboardType="decimal-pad"
                  />
                </View>
              </View>

              <Text style={styles.fieldLabel}>Note (Optional)</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Emergency fund, travel budget"
                placeholderTextColor="#ADB5BD"
                value={note}
                onChangeText={setNote}
              />
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setModalVisible(false)}>
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.createBtn} onPress={handleCreate}>
                <Text style={styles.createBtnText}>Create Account</Text>
              </TouchableOpacity>
            </View>
          </MagneticModalScrollView>
        </KeyboardSheetModal>

        {/* Currency List Picker with Deduced Suggestions + A–Z Shortcut Rail */}
        <CurrencyPickerModal
          visible={currencyPickerVisible}
          selectedCurrency={currency}
          existingCurrencies={existingCurrencies}
          isoCountryCode={loc.isoCountryCode}
          title="Account Currency"
          onSelect={(code) => setCurrency(code)}
          onClose={() => setCurrencyPickerVisible(false)}
        />

        <SmsThreadPickerModal
          visible={smsTargetAccount !== null}
          account={smsTargetAccount}
          currentBinding={smsTargetAccount ? bindingsByAccount[smsTargetAccount.id] || null : null}
          onBound={() => loadAccounts()}
          onClose={() => setSmsTargetAccount(null)}
        />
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
    paddingHorizontal: 20,
    paddingTop: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#212529',
  },
  addBtn: {
    backgroundColor: '#007AFF',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 18,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 14,
  },
  listContent: {
    gap: 12,
  },
  accountCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
  },
  accountCardArchived: {
    opacity: 0.65,
  },
  cardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  accountIconBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  accountIcon: {
    fontSize: 22,
  },
  cardInfo: {
    flex: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  accountName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#212529',
    flexShrink: 1,
  },
  archivedBadge: {
    backgroundColor: '#E9ECEF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  archivedBadgeText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#6C757D',
  },
  accountType: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
    fontWeight: '500',
  },
  accountNote: {
    fontSize: 11,
    color: '#ADB5BD',
    marginTop: 2,
  },
  smsChip: {
    alignSelf: 'flex-start',
    marginTop: 5,
    backgroundColor: '#F1F3F5',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  smsChipBound: {
    backgroundColor: '#E7F1FF',
  },
  smsChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#495057',
  },
  smsChipTextBound: {
    color: '#007AFF',
    fontWeight: '700',
  },
  cardRightWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  balanceText: {
    fontSize: 17,
    fontWeight: '700',
    color: '#212529',
  },
  chevron: {
    fontSize: 22,
    color: '#CED4DA',
    fontWeight: '600',
  },
  createAccountSheet: {
    paddingTop: 18,
    paddingBottom: 20,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#212529',
  },
  headerCloseBtn: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  headerCloseText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  createFormContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
  },
  formFieldsGroup: {
    gap: 4,
  },
  fieldLabelFirst: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
    marginBottom: 6,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
    marginBottom: 6,
    marginTop: 14,
  },
  input: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14,
    fontSize: 15,
    color: '#212529',
  },
  currencySelector: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    minHeight: 48,
  },
  currencySelectorLeft: {
    flex: 1,
    marginRight: 6,
  },
  currencySelectorCode: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  currencySelectorName: {
    fontSize: 11,
    color: '#6C757D',
  },
  currencySelectorArrow: {
    fontSize: 14,
    color: '#6C757D',
  },
  typeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  typeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 12,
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
  twoColumn: {
    flexDirection: 'row',
    gap: 12,
  },
  col: {
    flex: 1,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 22,
    marginBottom: 8,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: '#E9ECEF',
  },
  cancelBtnText: {
    color: '#495057',
    fontWeight: '600',
    fontSize: 15,
  },
  createBtn: {
    flex: 2,
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    backgroundColor: '#007AFF',
  },
  createBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
  },
});
