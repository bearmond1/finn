import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

import { CategoryTreeModal } from '@/components/category-tree-modal';
import { DateTimePickerModal } from '@/components/date-time-picker-modal';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import { TypeSwitcher } from '@/components/ui/type-switcher';
import {
  buildCategoryPathMap,
  createRecurringTransaction,
  filterCategoriesByType,
  getCurrentDateString,
  getDefaultCategory,
  getLastActiveAccount,
  getSystemTimezoneString,
  linkTransactionToRecurring,
  listTopUsedCategories,
  updateRecurringTransaction,
} from '@/db/repo';
import type {
  Account,
  Category,
  RecurringFrequency,
  RecurringTransaction,
  TransactionType,
} from '@/db/types';
import { isValidYmd } from '@/utils/datetime';
import { getErrorMessage } from '@/utils/errors';
import { isPrefilledZero } from '@/utils/format';

const FREQUENCIES: Array<{ key: RecurringFrequency; label: string }> = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'yearly', label: 'Yearly' },
];

export interface RecurringPrefill {
  type?: TransactionType;
  amountStr?: string;
  accountId?: string;
  toAccountId?: string;
  categoryId?: string;
  payee?: string;
  note?: string;
  startDate?: string;
  scheduledTime?: string;
  sourceTransactionId?: string;
}

interface RecurringEditorModalProps {
  visible: boolean;
  editingRule: RecurringTransaction | null;
  prefill: RecurringPrefill | null;
  accounts: Account[];
  categories: Category[];
  onSaved: () => void;
  onClose: () => void;
  onManageCategories: () => void;
}

export function RecurringEditorModal({
  visible,
  editingRule,
  prefill,
  accounts,
  categories,
  onSaved,
  onClose,
  onManageCategories,
}: RecurringEditorModalProps) {
  const [type, setType] = useState<TransactionType>('expense');
  const [amountStr, setAmountStr] = useState('');
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);
  const [toAccount, setToAccount] = useState<Account | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null);
  const [topCategories, setTopCategories] = useState<Category[]>([]);
  const [treeVisible, setTreeVisible] = useState(false);
  const [frequency, setFrequency] = useState<RecurringFrequency>('monthly');
  const [intervalStr, setIntervalStr] = useState('1');
  const [startDate, setStartDate] = useState(getCurrentDateString());
  const [hasSpecificTime, setHasSpecificTime] = useState(false);
  const [scheduledTime, setScheduledTime] = useState('09:00:00');
  const [autoSubmit, setAutoSubmit] = useState(false);
  const [payee, setPayee] = useState('');
  const [note, setNote] = useState('');
  const [subPicker, setSubPicker] = useState<'date' | 'time' | null>(null);

  useEffect(() => {
    if (!visible) {
      setTreeVisible(false);
      setSubPicker(null);
      return;
    }

    if (editingRule) {
      const acc = accounts.find((a) => a.id === editingRule.account_id) || null;
      const toAcc = editingRule.to_account_id
        ? accounts.find((a) => a.id === editingRule.to_account_id) || null
        : null;
      const validCats = filterCategoriesByType(categories, editingRule.type);
      const cat = editingRule.category_id
        ? validCats.find((c) => c.id === editingRule.category_id) ||
          getDefaultCategory(editingRule.type)
        : getDefaultCategory(editingRule.type);

      setType(editingRule.type);
      setAmountStr(String(editingRule.amount));
      setSelectedAccount(acc);
      setToAccount(toAcc);
      setSelectedCategory(editingRule.type === 'transfer' ? null : cat);
      setTopCategories(listTopUsedCategories(editingRule.type, 8));
      setFrequency(editingRule.frequency);
      setIntervalStr(String(editingRule.interval_count || 1));
      setStartDate(editingRule.effective_next_date);
      setHasSpecificTime(Boolean(editingRule.scheduled_time));
      setScheduledTime(editingRule.scheduled_time || '09:00:00');
      setAutoSubmit(editingRule.auto_submit);
      setPayee(editingRule.payee || '');
      setNote(editingRule.note || '');
      return;
    }

    const initType: TransactionType =
      prefill?.type === 'income' || prefill?.type === 'transfer' || prefill?.type === 'expense'
        ? prefill.type
        : 'expense';

    const initAcc =
      (prefill?.accountId ? accounts.find((a) => a.id === prefill.accountId) : null) ||
      getLastActiveAccount() ||
      accounts[0] ||
      null;

    const initToAcc =
      initType === 'transfer' && initAcc
        ? (prefill?.toAccountId
            ? accounts.find(
                (a) =>
                  a.id === prefill.toAccountId &&
                  a.id !== initAcc.id &&
                  a.currency === initAcc.currency
              )
            : null) ||
          accounts.find((a) => a.id !== initAcc.id && a.currency === initAcc.currency) ||
          null
        : null;

    const validCats = filterCategoriesByType(categories, initType);
    const initCat =
      initType === 'transfer'
        ? null
        : (prefill?.categoryId ? validCats.find((c) => c.id === prefill.categoryId) : null) ||
          getDefaultCategory(initType) ||
          validCats[0] ||
          null;

    const initStartDate =
      prefill?.startDate && isValidYmd(prefill.startDate)
        ? prefill.startDate
        : getCurrentDateString();
    const initTime =
      prefill?.scheduledTime && /^\d{2}:\d{2}/.test(prefill.scheduledTime)
        ? `${prefill.scheduledTime.slice(0, 5)}:00`
        : '09:00:00';

    setType(initType);
    setAmountStr(prefill?.amountStr || '');
    setSelectedAccount(initAcc);
    setToAccount(initToAcc);
    setSelectedCategory(initCat);
    setTopCategories(listTopUsedCategories(initType, 8));
    setFrequency('monthly');
    setIntervalStr('1');
    setStartDate(initStartDate);
    setHasSpecificTime(false);
    setScheduledTime(initTime);
    setAutoSubmit(false);
    setPayee(prefill?.payee || '');
    setNote(prefill?.note || '');
  }, [visible, editingRule, prefill, accounts, categories]);

  const handleFormTypeChange = (nextType: TransactionType) => {
    setType(nextType);
    setTopCategories(listTopUsedCategories(nextType, 8));
    if (nextType === 'transfer') {
      if (selectedAccount) {
        const target = accounts.find(
          (a) => a.id !== selectedAccount.id && a.currency === selectedAccount.currency
        );
        setToAccount(target || null);
      }
      return;
    }
    const validCats = filterCategoriesByType(categories, nextType);
    if (!selectedCategory || !validCats.some((c) => c.id === selectedCategory.id)) {
      setSelectedCategory(getDefaultCategory(nextType) || validCats[0] || null);
    }
  };

  const handleSave = () => {
    const amount = parseFloat(amountStr.replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('Invalid Amount', 'Enter a positive amount.');
      return;
    }
    if (!selectedAccount) {
      Alert.alert('Account Required', 'Select an account.');
      return;
    }
    if (type === 'transfer') {
      if (!toAccount) {
        Alert.alert('Destination Required', 'Select a destination account for this transfer.');
        return;
      }
      if (toAccount.id === selectedAccount.id) {
        Alert.alert('Invalid Transfer', 'Source and destination accounts must be different.');
        return;
      }
      if (toAccount.currency !== selectedAccount.currency) {
        Alert.alert(
          'Currency Mismatch',
          'Transfers must be between accounts with the same currency.'
        );
        return;
      }
    }

    const intervalCount = Math.max(1, parseInt(intervalStr.replace(/\D/g, '') || '1', 10));

    try {
      if (editingRule) {
        updateRecurringTransaction(editingRule.id, {
          amount,
          type,
          accountId: selectedAccount.id,
          toAccountId: type === 'transfer' ? toAccount?.id || null : null,
          categoryId: type === 'transfer' ? null : selectedCategory?.id || null,
          payee: payee.trim() || null,
          note: note.trim() || null,
          frequency,
          intervalCount,
          scheduledTime: hasSpecificTime ? scheduledTime : null,
          timezone: getSystemTimezoneString(),
          autoSubmit,
        });
      } else {
        const createdRule = createRecurringTransaction({
          amount,
          type,
          accountId: selectedAccount.id,
          toAccountId: type === 'transfer' ? toAccount?.id || null : null,
          categoryId: type === 'transfer' ? null : selectedCategory?.id || null,
          payee: payee.trim() || null,
          note: note.trim() || null,
          frequency,
          intervalCount,
          startDate,
          scheduledTime: hasSpecificTime ? scheduledTime : null,
          timezone: getSystemTimezoneString(),
          autoSubmit,
        });
        if (prefill?.sourceTransactionId) {
          linkTransactionToRecurring(prefill.sourceTransactionId, createdRule.id);
        }
      }
      onSaved();
      onClose();
    } catch (e: unknown) {
      Alert.alert('Could Not Save', getErrorMessage(e, 'Failed to save recurring transaction.'));
    }
  };

  const categoryPathMap = useMemo(() => buildCategoryPathMap(categories), [categories]);
  const validCategoriesForType = useMemo(
    () => filterCategoriesByType(categories, type),
    [categories, type]
  );

  const quickCategories = useMemo(() => {
    const validIds = new Set(validCategoriesForType.map((c) => c.id));
    const base = topCategories.filter((c) => validIds.size === 0 || validIds.has(c.id));
    if (!selectedCategory || (validIds.size > 0 && !validIds.has(selectedCategory.id))) {
      return base;
    }
    if (base.some((c) => c.id === selectedCategory.id)) return base;
    return [selectedCategory, ...base];
  }, [topCategories, selectedCategory, validCategoriesForType]);

  const transferTargets = useMemo(() => {
    if (!selectedAccount) return [];
    return accounts.filter(
      (a) => a.id !== selectedAccount.id && a.currency === selectedAccount.currency
    );
  }, [accounts, selectedAccount]);

  return (
    <>
      <KeyboardSheetModal
        visible={visible && subPicker === null && !treeVisible}
        onClose={onClose}
        maxHeightRatio={0.94}>
        <View style={styles.sheetHeader}>
          <Text style={styles.sheetTitle}>
            {editingRule ? 'Edit Recurring' : 'New Recurring Transaction'}
          </Text>
          <Pressable onPress={onClose} style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>Close</Text>
          </Pressable>
        </View>

        <MagneticModalScrollView>
          <TypeSwitcher value={type} onChange={handleFormTypeChange} />

          <Text style={styles.fieldLabel}>
            Amount ({selectedAccount ? selectedAccount.currency : 'USD'})
          </Text>
          <TextInput
            style={styles.input}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor="#ADB5BD"
            value={amountStr}
            onChangeText={setAmountStr}
            onFocus={() => {
              if (isPrefilledZero(amountStr)) {
                setAmountStr('');
              }
            }}
          />

          <Text style={styles.fieldLabel}>
            {type === 'transfer' ? 'From Account' : 'Account'}
          </Text>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.chipRow}>
            {accounts.map((acc) => (
              <TouchableOpacity
                key={acc.id}
                style={[styles.chip, selectedAccount?.id === acc.id && styles.chipActive]}
                onPress={() => {
                  setSelectedAccount(acc);
                  if (type === 'transfer') {
                    const nextTo = accounts.find(
                      (a) => a.id !== acc.id && a.currency === acc.currency
                    );
                    setToAccount(nextTo || null);
                  }
                }}>
                <Text style={styles.chipIcon}>{acc.icon || '💳'}</Text>
                <Text
                  style={[
                    styles.chipText,
                    selectedAccount?.id === acc.id && styles.chipTextActive,
                  ]}>
                  {acc.name} ({acc.currency})
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {type === 'transfer' ? (
            <>
              <Text style={styles.fieldLabel}>To Account (Same Currency)</Text>
              {transferTargets.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.chipRow}>
                  {transferTargets.map((acc) => (
                    <TouchableOpacity
                      key={acc.id}
                      style={[styles.chip, toAccount?.id === acc.id && styles.chipActive]}
                      onPress={() => setToAccount(acc)}>
                      <Text style={styles.chipIcon}>{acc.icon || '💳'}</Text>
                      <Text
                        style={[
                          styles.chipText,
                          toAccount?.id === acc.id && styles.chipTextActive,
                        ]}>
                        {acc.name} ({acc.currency})
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              ) : (
                <Text style={styles.helperText}>
                  Create another {selectedAccount?.currency || ''} account to schedule transfers.
                </Text>
              )}
            </>
          ) : (
            <>
              <Text style={styles.fieldLabel}>Category</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.chipRow}>
                {quickCategories.map((cat) => (
                  <TouchableOpacity
                    key={cat.id}
                    style={[styles.chip, selectedCategory?.id === cat.id && styles.chipActive]}
                    onPress={() => setSelectedCategory(cat)}>
                    <Text style={styles.chipIcon}>{cat.icon || '📦'}</Text>
                    <Text
                      style={[
                        styles.chipText,
                        selectedCategory?.id === cat.id && styles.chipTextActive,
                      ]}>
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <TouchableOpacity style={styles.treeBtn} onPress={() => setTreeVisible(true)}>
                <Text style={styles.treeBtnText} numberOfLines={1}>
                  {selectedCategory?.icon || '📦'}{' '}
                  {selectedCategory
                    ? categoryPathMap.get(selectedCategory.id) || selectedCategory.name
                    : 'Choose from category tree'}{' '}
                  ▾
                </Text>
              </TouchableOpacity>
            </>
          )}

          <Text style={styles.fieldLabel}>Repeat Frequency</Text>
          <View style={styles.freqRow}>
            {FREQUENCIES.map((f) => (
              <TouchableOpacity
                key={f.key}
                style={[styles.freqChip, frequency === f.key && styles.freqChipActive]}
                onPress={() => setFrequency(f.key)}>
                <Text
                  style={[styles.freqChipText, frequency === f.key && styles.freqChipTextActive]}>
                  {f.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.twoCol}>
            <View style={styles.col}>
              <Text style={styles.fieldLabel}>Every (Interval)</Text>
              <TextInput
                style={styles.input}
                keyboardType="number-pad"
                value={intervalStr}
                onChangeText={(txt) => setIntervalStr(txt.replace(/\D/g, '').slice(0, 3))}
                onFocus={() => {
                  if (isPrefilledZero(intervalStr)) {
                    setIntervalStr('');
                  }
                }}
                placeholder="1"
                placeholderTextColor="#ADB5BD"
              />
            </View>

            {!editingRule ? (
              <View style={styles.col}>
                <Text style={styles.fieldLabel}>First Payment Date</Text>
                <TouchableOpacity
                  style={styles.pickerBtn}
                  onPress={() => setSubPicker('date')}>
                  <Text style={styles.pickerBtnText}>{startDate} ▾</Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>

          <View style={styles.switchCard}>
            <View style={styles.switchRow}>
              <View style={styles.switchTextWrap}>
                <Text style={styles.switchTitle}>Specify Time of Day</Text>
                <Text style={styles.switchSub}>
                  {hasSpecificTime
                    ? `Appears for approval & records at ${scheduledTime.slice(0, 5)}`
                    : 'No time set — waits for approval entire day'}
                </Text>
              </View>
              <Switch
                value={hasSpecificTime}
                onValueChange={setHasSpecificTime}
                trackColor={{ false: '#CED4DA', true: '#007AFF' }}
                thumbColor="#FFFFFF"
              />
            </View>

            {hasSpecificTime ? (
              <TouchableOpacity
                style={styles.timeSelectBtn}
                onPress={() => setSubPicker('time')}>
                <Text style={styles.timeSelectBtnText}>
                  ⏰ Scheduled Time: {scheduledTime.slice(0, 5)} (Tap to change)
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <View style={styles.switchCard}>
            <View style={styles.switchRow}>
              <View style={styles.switchTextWrap}>
                <Text style={styles.switchTitle}>
                  {autoSubmit ? 'Auto-Submitted' : 'Requires Approval'}
                </Text>
                <Text style={styles.switchSub}>
                  {autoSubmit
                    ? 'Automatically records transaction when due'
                    : 'Shows in Waiting for Approval at top of Feed when due'}
                </Text>
              </View>
              <Switch
                value={autoSubmit}
                onValueChange={setAutoSubmit}
                trackColor={{ false: '#CED4DA', true: '#2E7D32' }}
                thumbColor="#FFFFFF"
              />
            </View>
          </View>

          <Text style={styles.fieldLabel}>Payee / Title</Text>
          <TextInput
            style={styles.input}
            placeholder="e.g. Netflix, Landlord, Payroll"
            placeholderTextColor="#ADB5BD"
            value={payee}
            onChangeText={setPayee}
          />

          <Text style={styles.fieldLabel}>Note (Optional)</Text>
          <TextInput
            style={styles.input}
            placeholder="Optional note..."
            placeholderTextColor="#ADB5BD"
            value={note}
            onChangeText={setNote}
          />

          <View style={styles.formActions}>
            <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.saveBtn} onPress={handleSave}>
              <Text style={styles.saveBtnText}>
                {editingRule ? 'Save Changes' : 'Create Schedule'}
              </Text>
            </TouchableOpacity>
          </View>
        </MagneticModalScrollView>
      </KeyboardSheetModal>

      <CategoryTreeModal
        visible={treeVisible}
        categories={categories}
        type={type}
        selectedCategoryId={selectedCategory?.id}
        onSelect={(cat) => setSelectedCategory(cat)}
        onClose={() => setTreeVisible(false)}
        onManage={() => {
          setTreeVisible(false);
          onClose();
          onManageCategories();
        }}
      />

      <DateTimePickerModal
        visible={subPicker !== null}
        date={startDate}
        time={scheduledTime}
        title={subPicker === 'time' ? 'Recurring Time' : 'Next Payment Date'}
        mode={subPicker === 'time' ? 'time' : 'date'}
        futurePresets={subPicker !== 'time'}
        onConfirm={(val) => {
          if (subPicker === 'date') setStartDate(val.date);
          if (subPicker === 'time') setScheduledTime(val.time);
          setSubPicker(null);
        }}
        onClose={() => setSubPicker(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  sheetTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: '#212529',
    flex: 1,
    marginRight: 10,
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
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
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
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 15,
    color: '#212529',
  },
  chipRow: {
    gap: 8,
    paddingVertical: 2,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#F1F3F5',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  chipActive: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
  },
  chipIcon: {
    fontSize: 14,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  chipTextActive: {
    color: '#007AFF',
    fontWeight: '700',
  },
  helperText: {
    fontSize: 13,
    color: '#868E96',
    fontStyle: 'italic',
  },
  treeBtn: {
    marginTop: 8,
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  treeBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
  },
  freqRow: {
    flexDirection: 'row',
    gap: 8,
  },
  freqChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
  },
  freqChipActive: {
    backgroundColor: '#007AFF',
  },
  freqChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  freqChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  twoCol: {
    flexDirection: 'row',
    gap: 10,
  },
  col: {
    flex: 1,
  },
  pickerBtn: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    alignItems: 'center',
  },
  pickerBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
  },
  switchCard: {
    marginTop: 12,
    backgroundColor: '#F8F9FA',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  switchTextWrap: {
    flex: 1,
  },
  switchTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#212529',
  },
  switchSub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  timeSelectBtn: {
    marginTop: 10,
    backgroundColor: '#E7F1FF',
    borderRadius: 10,
    paddingVertical: 9,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  timeSelectBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#007AFF',
  },
  formActions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
    marginBottom: 12,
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
