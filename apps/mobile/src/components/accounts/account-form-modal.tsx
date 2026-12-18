import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { CurrencyPickerModal } from '@/components/currency-picker-modal';
import { EmojiPicker } from '@/components/emoji-picker';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import { ACCOUNT_TYPES } from '@/constants/accounts';
import { CURRENCY_BY_CODE, deduceSuggestedCurrencies } from '@/constants/currencies';
import { createAccount, updateAccount } from '@/db/accounts';
import type { Account, AccountType } from '@/db/types';
import { getErrorMessage } from '@/utils/errors';
import { isPrefilledZero } from '@/utils/format';

interface AccountFormModalProps {
  visible: boolean;
  editingAccount?: Account | null;
  existingCurrencies?: string[];
  isoCountryCode?: string | null;
  onSaved: () => void;
  onClose: () => void;
}

export function AccountFormModal({
  visible,
  editingAccount = null,
  existingCurrencies = [],
  isoCountryCode = null,
  onSaved,
  onClose,
}: AccountFormModalProps) {
  const isEditing = editingAccount !== null;

  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('checking');
  const [currency, setCurrency] = useState('USD');
  const [initialBalanceStr, setInitialBalanceStr] = useState('0');
  const [icon, setIcon] = useState('💳');
  const [note, setNote] = useState('');
  const [currencyPickerVisible, setCurrencyPickerVisible] = useState(false);

  const wasVisibleRef = useRef(false);

  // Sync form fields ONLY when the modal opens so background refreshes never overwrite edits
  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!visible) {
      setCurrencyPickerVisible(false);
      return;
    }
    if (!justOpened) return;

    if (editingAccount) {
      setName(editingAccount.name);
      setType(editingAccount.type);
      setCurrency(editingAccount.currency);
      setInitialBalanceStr(String(editingAccount.initial_balance));
      setIcon(editingAccount.icon || '💳');
      setNote(editingAccount.note || '');
    } else {
      const suggested = deduceSuggestedCurrencies({
        existingCurrencies,
        isoCountryCode,
      });
      setCurrency(suggested[0]?.currency.code || 'USD');
      setName('');
      setType('checking');
      setInitialBalanceStr('0');
      setIcon('💳');
      setNote('');
    }
  }, [visible, editingAccount, existingCurrencies, isoCountryCode]);

  const handleSubmit = () => {
    if (!name.trim()) {
      Alert.alert('Validation Error', 'Account name is required.');
      return;
    }
    const trimmedBal = initialBalanceStr.trim();
    const parsedInitial = trimmedBal === '' ? 0 : parseFloat(trimmedBal.replace(',', '.'));
    if (!Number.isFinite(parsedInitial)) {
      Alert.alert('Validation Error', 'Initial balance must be a valid number.');
      return;
    }

    try {
      if (editingAccount) {
        updateAccount(editingAccount.id, {
          name: name.trim(),
          type,
          initial_balance: parsedInitial,
          icon: icon.trim() || '💳',
          note: note.trim() || null,
        });
      } else {
        const curr = currency.trim().toUpperCase();
        if (curr.length !== 3) {
          Alert.alert('Validation Error', 'Choose a valid currency.');
          return;
        }
        const typeObj = ACCOUNT_TYPES.find((t) => t.value === type);
        createAccount({
          name: name.trim(),
          type,
          currency: curr,
          initial_balance: parsedInitial,
          icon: typeObj?.icon || '💳',
          note: note.trim() || undefined,
        });
      }
      onSaved();
      onClose();
    } catch (e: unknown) {
      Alert.alert(
        isEditing ? 'Update Failed' : 'Error Creating Account',
        getErrorMessage(e, 'Could not save account.')
      );
    }
  };

  const selectedCurrencyInfo = CURRENCY_BY_CODE[currency];

  return (
    <>
      <KeyboardSheetModal
        visible={visible && !currencyPickerVisible}
        onClose={onClose}
        maxHeightRatio={isEditing ? 0.88 : 0.95}
        fillHeight={!isEditing}
        sheetStyle={!isEditing ? styles.createSheet : undefined}>
        <View style={styles.headerRow}>
          <Text style={styles.modalTitle}>{isEditing ? 'Edit Account' : 'New Account'}</Text>
          <Pressable onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>Close</Text>
          </Pressable>
        </View>

        <MagneticModalScrollView>
          <Text style={styles.fieldLabelFirst}>Account Name</Text>
          <TextInput
            style={styles.input}
            placeholder={isEditing ? 'Account name' : 'e.g. Chase Sapphire, Cash, Revolut'}
            placeholderTextColor="#ADB5BD"
            value={name}
            onChangeText={setName}
          />

          <Text style={styles.fieldLabel}>Account Type</Text>
          <View style={styles.typeRow}>
            {ACCOUNT_TYPES.map((t) => (
              <TouchableOpacity
                key={t.value}
                style={[styles.typeChip, type === t.value && styles.typeChipActive]}
                onPress={() => {
                  setType(t.value);
                  setIcon(t.icon);
                }}>
                <Text style={styles.typeChipIcon}>{t.icon}</Text>
                <Text style={[styles.typeChipText, type === t.value && styles.typeChipTextActive]}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {isEditing ? (
            <>
              <Text style={styles.fieldLabel}>Initial Balance ({editingAccount.currency})</Text>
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
            </>
          ) : (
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
          )}

          <Text style={styles.fieldLabel}>Note (Optional)</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g. Emergency fund, travel budget"
            placeholderTextColor="#ADB5BD"
            value={note}
            onChangeText={setNote}
          />

          {isEditing ? (
            <Text style={styles.currencyHint}>
              Currency ({editingAccount.currency}) is fixed per account to preserve transaction
              history.
            </Text>
          ) : null}

          <View style={styles.modalActions}>
            <Pressable style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </Pressable>
            <Pressable style={styles.saveBtn} onPress={handleSubmit}>
              <Text style={styles.saveBtnText}>
                {isEditing ? 'Save' : 'Create Account'}
              </Text>
            </Pressable>
          </View>
        </MagneticModalScrollView>
      </KeyboardSheetModal>

      {!isEditing ? (
        <CurrencyPickerModal
          visible={currencyPickerVisible}
          selectedCurrency={currency}
          existingCurrencies={existingCurrencies}
          isoCountryCode={isoCountryCode}
          title="Account Currency"
          onSelect={(code) => setCurrency(code)}
          onClose={() => setCurrencyPickerVisible(false)}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  createSheet: {
    paddingTop: 18,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#212529',
  },
  closeBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  closeBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#007AFF',
  },
  fieldLabelFirst: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    marginTop: 14,
    marginBottom: 6,
  },
  input: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: '#212529',
  },
  typeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  typeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F1F3F5',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  typeChipActive: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
  },
  typeChipIcon: {
    fontSize: 15,
  },
  typeChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  typeChipTextActive: {
    color: '#007AFF',
    fontWeight: '700',
  },
  twoColumn: {
    flexDirection: 'row',
    gap: 10,
  },
  col: {
    flex: 1,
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
  },
  currencySelectorLeft: {
    flex: 1,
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
    marginLeft: 4,
  },
  currencyHint: {
    marginTop: 10,
    fontSize: 12,
    color: '#868E96',
    fontStyle: 'italic',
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
