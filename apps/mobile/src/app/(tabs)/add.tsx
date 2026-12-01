import React, { ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { CategoryTreeModal } from '@/components/category-tree-modal';
import {
  buildCategoryPathMap,
  createTransaction,
  getCurrentDateString,
  getCurrentTimeString,
  getDefaultCategory,
  getLastActiveAccount,
  getSystemTimezoneString,
  listAccounts,
  listCategories,
  listTopUsedCategories,
} from '@/db/repo';
import { Account, Category, TransactionType } from '@/db/types';

export default function AddTransactionScreen() {
  const params = useLocalSearchParams<{ accountId?: string }>();
  const amountInputRef = useRef<ComponentRef<typeof TextInput>>(null);

  const [type, setType] = useState<TransactionType>('expense');
  const [amountStr, setAmountStr] = useState('');
  const [payee, setPayee] = useState('');
  const [note, setNote] = useState('');

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);
  const [toAccount, setToAccount] = useState<Account | null>(null);

  const [categories, setCategories] = useState<Category[]>([]);
  const [topCategories, setTopCategories] = useState<Category[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null);
  const [treeModalVisible, setTreeModalVisible] = useState(false);

  const [currentTime, setCurrentTime] = useState({
    date: getCurrentDateString(),
    time: getCurrentTimeString(),
    tz: getSystemTimezoneString(),
  });

  const loadDependencies = useCallback(
    (txnType: TransactionType) => {
      try {
        const accs = listAccounts();
        setAccounts(accs);

        const paramAcc = params.accountId
          ? accs.find((a) => a.id === params.accountId) || null
          : null;
        setSelectedAccount((prev) => {
          if (paramAcc) return paramAcc;
          if (prev && accs.some((a) => a.id === prev.id)) {
            return accs.find((a) => a.id === prev.id) || prev;
          }
          return getLastActiveAccount() || (accs.length > 0 ? accs[0] : null);
        });

        const allCats = listCategories();
        setCategories(allCats);

        const top = listTopUsedCategories(txnType, 8);
        setTopCategories(top);

        setSelectedCategory((prev) => {
          if (prev && allCats.some((c) => c.id === prev.id)) {
            return allCats.find((c) => c.id === prev.id) || prev;
          }
          return getDefaultCategory(txnType);
        });
      } catch (e) {
        console.error('Error loading add txn dependencies:', e);
      }
    },
    [params.accountId]
  );

  // Reload data and automatically open decimal numpad on every screen focus
  useFocusEffect(
    useCallback(() => {
      loadDependencies(type);

      let focusTimeout: ReturnType<typeof setTimeout> | null = null;
      const rafId = requestAnimationFrame(() => {
        focusTimeout = setTimeout(() => {
          amountInputRef.current?.focus();
        }, 120);
      });

      return () => {
        cancelAnimationFrame(rafId);
        if (focusTimeout) clearTimeout(focusTimeout);
      };
    }, [loadDependencies, type])
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime({
        date: getCurrentDateString(),
        time: getCurrentTimeString(),
        tz: getSystemTimezoneString(),
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleTypeChange = (newType: TransactionType) => {
    setType(newType);
    const top = listTopUsedCategories(newType, 8);
    setTopCategories(top);
    const defaultCat = getDefaultCategory(newType);
    setSelectedCategory(defaultCat);
    if (newType === 'transfer' && selectedAccount) {
      const otherSameCurrency = accounts.find(
        (a) => a.id !== selectedAccount.id && a.currency === selectedAccount.currency
      );
      setToAccount(otherSameCurrency || null);
    }
  };

  const handleSave = () => {
    const normalized = amountStr.replace(',', '.');
    const amount = parseFloat(normalized);
    if (isNaN(amount) || amount <= 0) {
      Alert.alert('Invalid Amount', 'Please enter a valid positive amount.');
      amountInputRef.current?.focus();
      return;
    }

    if (!selectedAccount) {
      Alert.alert('No Account', 'Please select or create an account.');
      return;
    }

    if (type === 'transfer') {
      if (!toAccount) {
        Alert.alert('Destination Required', 'Select a destination account in the same currency.');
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

    try {
      createTransaction({
        amount,
        type,
        accountId: selectedAccount.id,
        toAccountId: type === 'transfer' ? toAccount?.id : null,
        categoryId: type === 'transfer' ? null : selectedCategory?.id,
        payee: payee.trim() || null,
        note: note.trim() || null,
      });

      setAmountStr('');
      setPayee('');
      setNote('');
      router.replace('/' as any);
    } catch (e: any) {
      Alert.alert('Error Saving Transaction', e.message || 'Unknown error');
    }
  };

  const categoryPathMap = useMemo(() => buildCategoryPathMap(categories), [categories]);

  // Quick list: top used categories, always keeping currently selected category visible
  const quickCategories = useMemo(() => {
    if (!selectedCategory) return topCategories;
    if (topCategories.some((c) => c.id === selectedCategory.id)) {
      return topCategories;
    }
    return [selectedCategory, ...topCategories];
  }, [topCategories, selectedCategory]);

  const transferTargets = useMemo(() => {
    if (!selectedAccount) return [];
    return accounts.filter(
      (a) => a.id !== selectedAccount.id && a.currency === selectedAccount.currency
    );
  }, [accounts, selectedAccount]);

  const selectedCategoryPath = selectedCategory
    ? categoryPathMap.get(selectedCategory.id) || selectedCategory.name
    : 'None';

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.container}>
        <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
          {/* Header */}
          <View style={styles.topBar}>
            <Text style={styles.screenTitle}>Add Transaction</Text>
            <View style={styles.timestampBadge}>
              <Text style={styles.timestampText}>
                {currentTime.date} {currentTime.time} ({currentTime.tz})
              </Text>
            </View>
          </View>

          {/* Type Selector */}
          <View style={styles.typeSwitcher}>
            {(['expense', 'income', 'transfer'] as TransactionType[]).map((t) => (
              <TouchableOpacity
                key={t}
                style={[styles.typeBtn, type === t && styles.typeBtnActive]}
                onPress={() => handleTypeChange(t)}>
                <Text style={[styles.typeBtnText, type === t && styles.typeBtnTextActive]}>
                  {t.toUpperCase()}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Amount Input (auto-opens numpad on focus) */}
          <TouchableOpacity
            activeOpacity={1}
            style={styles.amountContainer}
            onPress={() => amountInputRef.current?.focus()}>
            <Text style={styles.currencySymbol}>
              {selectedAccount ? selectedAccount.currency : '$'}
            </Text>
            <TextInput
              ref={amountInputRef}
              style={styles.amountInput}
              keyboardType="decimal-pad"
              showSoftInputOnFocus
              placeholder="0.00"
              placeholderTextColor="#CED4DA"
              value={amountStr}
              onChangeText={setAmountStr}
              autoFocus
            />
          </TouchableOpacity>

          {/* Account Selector */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>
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
                      const nextTarget = accounts.find(
                        (a) => a.id !== acc.id && a.currency === acc.currency
                      );
                      setToAccount(nextTarget || null);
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
          </View>

          {/* Transfer Destination OR Category Picker */}
          {type === 'transfer' ? (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>To Account (Same Currency)</Text>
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
                <Text style={styles.hintText}>
                  Create another {selectedAccount?.currency || ''} account to transfer funds.
                </Text>
              )}
            </View>
          ) : (
            <View style={styles.section}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionLabel}>Top Categories</Text>
                <TouchableOpacity onPress={() => router.push('/categories' as any)}>
                  <Text style={styles.customizeLink}>Customize</Text>
                </TouchableOpacity>
              </View>

              {/* Quick Horizontal List: Top Used Categories */}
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

              {/* Button under quick list to choose from full category tree */}
              <TouchableOpacity
                style={styles.treePickerBtn}
                onPress={() => setTreeModalVisible(true)}>
                <View style={styles.treePickerLeft}>
                  <Text style={styles.treePickerTitle}>Choose from category tree</Text>
                  <Text style={styles.treePickerPath} numberOfLines={1}>
                    {selectedCategory?.icon || '📦'} {selectedCategoryPath}
                  </Text>
                </View>
                <Text style={styles.treePickerArrow}>▾</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Payee / Description */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Payee / Merchant</Text>
            <TextInput
              style={styles.textInput}
              placeholder="e.g. Starbucks, Uber, Apple"
              placeholderTextColor="#ADB5BD"
              value={payee}
              onChangeText={setPayee}
            />
          </View>

          {/* Note */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Note</Text>
            <TextInput
              style={[styles.textInput, styles.noteInput]}
              placeholder="Optional notes or tags..."
              placeholderTextColor="#ADB5BD"
              value={note}
              onChangeText={setNote}
              multiline
            />
          </View>

          {/* Save Button */}
          <TouchableOpacity style={styles.saveBtn} onPress={handleSave}>
            <Text style={styles.saveBtnText}>Save {type.toUpperCase()}</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>

      <CategoryTreeModal
        visible={treeModalVisible}
        categories={categories}
        type={type}
        selectedCategoryId={selectedCategory?.id}
        onSelect={(cat) => setSelectedCategory(cat)}
        onClose={() => setTreeModalVisible(false)}
        onManage={() => router.push('/categories' as any)}
      />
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
  scrollContent: {
    padding: 20,
    paddingBottom: 110,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  screenTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#212529',
  },
  timestampBadge: {
    backgroundColor: '#E9ECEF',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
  },
  timestampText: {
    fontSize: 11,
    color: '#495057',
    fontWeight: '500',
  },
  typeSwitcher: {
    flexDirection: 'row',
    backgroundColor: '#E9ECEF',
    borderRadius: 12,
    padding: 4,
    marginBottom: 16,
  },
  typeBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 8,
  },
  typeBtnActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  typeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6C757D',
  },
  typeBtnTextActive: {
    color: '#212529',
  },
  amountContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    padding: 18,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    marginBottom: 18,
  },
  currencySymbol: {
    fontSize: 30,
    fontWeight: '600',
    color: '#6C757D',
    marginRight: 8,
  },
  amountInput: {
    fontSize: 40,
    fontWeight: '700',
    color: '#212529',
    minWidth: 120,
  },
  section: {
    marginBottom: 18,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6C757D',
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  customizeLink: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
    marginBottom: 8,
  },
  chipRow: {
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#DEE2E6',
  },
  chipActive: {
    backgroundColor: '#212529',
    borderColor: '#212529',
  },
  chipIcon: {
    fontSize: 14,
    marginRight: 6,
  },
  chipText: {
    fontSize: 13,
    color: '#495057',
    fontWeight: '500',
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  treePickerBtn: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CED4DA',
    borderRadius: 12,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  treePickerLeft: {
    flex: 1,
    marginRight: 8,
  },
  treePickerTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#007AFF',
  },
  treePickerPath: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  treePickerArrow: {
    fontSize: 16,
    color: '#6C757D',
  },
  hintText: {
    fontSize: 13,
    color: '#868E96',
  },
  textInput: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
    color: '#212529',
  },
  noteInput: {
    height: 70,
    textAlignVertical: 'top',
  },
  saveBtn: {
    backgroundColor: '#007AFF',
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: 'center',
    marginTop: 10,
    shadowColor: '#007AFF',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
  },
});
