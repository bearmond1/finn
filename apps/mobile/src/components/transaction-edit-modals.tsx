import React, { useEffect, useState } from 'react';
import {
  KeyboardTypeOptions,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { Account } from '@/db/types';
import { formatMoney, isPrefilledZero } from '@/utils/format';
import { KeyboardSheetModal } from './keyboard-sheet-modal';
import { MagneticModalScrollView } from './magnetic-modal-scroll-view';

interface AccountPickerModalProps {
  visible: boolean;
  title: string;
  accounts: Account[];
  selectedAccountId?: string | null;
  onSelect: (account: Account) => void;
  onOpenAccount?: (accountId: string) => void;
  onClose: () => void;
}

export function AccountPickerModal({
  visible,
  title,
  accounts,
  selectedAccountId,
  onSelect,
  onOpenAccount,
  onClose,
}: AccountPickerModalProps) {
  return (
    <KeyboardSheetModal visible={visible} onClose={onClose} maxHeightRatio={0.82}>
      <View style={styles.header}>
        <Text style={styles.title}>{title}</Text>
        <View style={styles.headerRight}>
          {selectedAccountId && onOpenAccount ? (
            <TouchableOpacity
              style={styles.openAccBtn}
              onPress={() => {
                onClose();
                onOpenAccount(selectedAccountId);
              }}>
              <Text style={styles.openAccBtnText}>View Account ›</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>Done</Text>
          </TouchableOpacity>
        </View>
      </View>

      <MagneticModalScrollView>
        {accounts.length === 0 ? (
          <Text style={styles.emptyText}>No eligible accounts available.</Text>
        ) : (
          accounts.map((acc) => {
            const isSelected = acc.id === selectedAccountId;
            return (
              <TouchableOpacity
                key={acc.id}
                style={[styles.accRow, isSelected && styles.accRowSelected]}
                onPress={() => {
                  onSelect(acc);
                  onClose();
                }}>
                <View style={styles.accIconBox}>
                  <Text style={styles.accIcon}>{acc.icon || '💳'}</Text>
                </View>
                <View style={styles.accInfo}>
                  <Text style={[styles.accName, isSelected && styles.accNameSelected]}>
                    {acc.name}
                  </Text>
                  <Text style={styles.accSub}>
                    {acc.type.toUpperCase()} • {acc.currency} {formatMoney(acc.balance || 0)}
                  </Text>
                </View>
                {isSelected && <Text style={styles.check}>✓</Text>}
              </TouchableOpacity>
            );
          })
        )}
      </MagneticModalScrollView>
    </KeyboardSheetModal>
  );
}

interface FieldEditModalProps {
  visible: boolean;
  title: string;
  initialValue: string;
  placeholder?: string;
  prefix?: string;
  keyboardType?: KeyboardTypeOptions;
  multiline?: boolean;
  allowClear?: boolean;
  onSave: (value: string) => void;
  onClose: () => void;
}

export function FieldEditModal({
  visible,
  title,
  initialValue,
  placeholder,
  prefix,
  keyboardType = 'default',
  multiline = false,
  allowClear = false,
  onSave,
  onClose,
}: FieldEditModalProps) {
  const [value, setValue] = useState(initialValue);

  const isNumericKeyboard =
    keyboardType === 'decimal-pad' ||
    keyboardType === 'number-pad' ||
    keyboardType === 'numeric';

  useEffect(() => {
    if (visible) {
      setValue(isNumericKeyboard && isPrefilledZero(initialValue) ? '' : initialValue);
    }
  }, [visible, initialValue, isNumericKeyboard]);

  const handleConfirm = () => {
    onSave(value);
  };

  return (
    <KeyboardSheetModal visible={visible} onClose={onClose} maxHeightRatio={0.78}>
      <View style={styles.header}>
        <Text style={styles.title}>{title}</Text>
        {allowClear && value.length > 0 && (
          <TouchableOpacity onPress={() => setValue('')} style={styles.closeBtn}>
            <Text style={styles.clearText}>Clear</Text>
          </TouchableOpacity>
        )}
      </View>

      <MagneticModalScrollView>
        <View style={[styles.inputWrap, multiline && styles.inputWrapMultiline]}>
          {prefix ? <Text style={styles.prefix}>{prefix}</Text> : null}
          <TextInput
            style={[styles.input, multiline && styles.multilineInput]}
            value={value}
            onChangeText={setValue}
            onFocus={() => {
              if (isNumericKeyboard && isPrefilledZero(value)) {
                setValue('');
              }
            }}
            placeholder={placeholder}
            placeholderTextColor="#ADB5BD"
            keyboardType={keyboardType}
            multiline={multiline}
            autoFocus
            selectTextOnFocus={!multiline}
            returnKeyType={multiline ? 'default' : 'done'}
            onSubmitEditing={multiline ? undefined : handleConfirm}
          />
        </View>

        <View style={styles.actions}>
          <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
            <Text style={styles.cancelBtnText}>Cancel</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.saveBtn} onPress={handleConfirm}>
            <Text style={styles.saveBtnText}>Save</Text>
          </TouchableOpacity>
        </View>
      </MagneticModalScrollView>
    </KeyboardSheetModal>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 19,
    fontWeight: '700',
    color: '#212529',
  },
  openAccBtn: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  openAccBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#007AFF',
  },
  closeBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  closeBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#495057',
  },
  clearText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#D32F2F',
  },
  accRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#F1F3F5',
    marginBottom: 8,
    backgroundColor: '#FFFFFF',
  },
  accRowSelected: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
  },
  accIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  accIcon: {
    fontSize: 20,
  },
  accInfo: {
    flex: 1,
  },
  accName: {
    fontSize: 15,
    fontWeight: '600',
    color: '#212529',
  },
  accNameSelected: {
    color: '#007AFF',
    fontWeight: '700',
  },
  accSub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  check: {
    fontSize: 16,
    fontWeight: '700',
    color: '#007AFF',
    marginLeft: 8,
  },
  emptyText: {
    textAlign: 'center',
    color: '#868E96',
    paddingVertical: 28,
    fontSize: 14,
  },
  inputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 12,
  },
  inputWrapMultiline: {
    alignItems: 'flex-start',
    paddingVertical: 8,
  },
  prefix: {
    fontSize: 18,
    fontWeight: '700',
    color: '#6C757D',
    marginRight: 8,
  },
  input: {
    flex: 1,
    paddingVertical: 12,
    fontSize: 16,
    color: '#212529',
  },
  multilineInput: {
    minHeight: 100,
    textAlignVertical: 'top',
    paddingVertical: 4,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 18,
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
