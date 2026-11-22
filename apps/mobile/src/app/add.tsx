import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';

import {
  listAccounts,
  listCategories,
  createTransaction,
  getLastActiveAccount,
  getDefaultCategory,
  getCurrentDateString,
  getCurrentTimeString,
  getSystemTimezoneString,
} from '../db/repo';
import { Account, Category, TransactionType } from '../db/types';

export default function AddTransactionScreen() {
  const [type, setType] = useState<TransactionType>('expense');
  const [amountStr, setAmountStr] = useState('');
  const [payee, setPayee] = useState('');
  const [note, setNote] = useState('');

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [selectedAccount, setSelectedAccount] = useState<Account | null>(null);

  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null);

  const [currentTime, setCurrentTime] = useState({
    date: getCurrentDateString(),
    time: getCurrentTimeString(),
    tz: getSystemTimezoneString(),
  });

  useEffect(() => {
    try {
      const accs = listAccounts();
      setAccounts(accs);
      const defaultAcc = getLastActiveAccount() || (accs.length > 0 ? accs[0] : null);
      setSelectedAccount(defaultAcc);

      const cats = listCategories();
      setCategories(cats);
      const defaultCat = getDefaultCategory('expense');
      setSelectedCategory(defaultCat);
    } catch (e: any) {
      console.error('Error loading add txn dependencies:', e);
    }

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
    const defaultCat = getDefaultCategory(newType);
    setSelectedCategory(defaultCat);
  };

  const handleSave = () => {
    const amount = parseFloat(amountStr);
    if (isNaN(amount) || amount <= 0) {
      Alert.alert('Invalid Amount', 'Please enter a valid positive amount.');
      return;
    }

    if (!selectedAccount) {
      Alert.alert('No Account', 'Please select or create an account.');
      return;
    }

    try {
      createTransaction({
        amount,
        type,
        accountId: selectedAccount.id,
        categoryId: selectedCategory?.id,
        payee: payee.trim() || null,
        note: note.trim() || null,
      });

      // Clear input and return to feed
      setAmountStr('');
      setPayee('');
      setNote('');
      router.replace('/');
    } catch (e: any) {
      Alert.alert('Error Saving Transaction', e.message || 'Unknown error');
    }
  };

  const filteredCategories = categories.filter((c) => {
    if (type === 'income') {
      return c.parent_id === null || c.name.toLowerCase().includes('income');
    }
    return !c.name.toLowerCase().includes('income');
  });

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

          {/* Amount Input */}
          <View style={styles.amountContainer}>
            <Text style={styles.currencySymbol}>{selectedAccount ? selectedAccount.currency : '$'}</Text>
            <TextInput
              style={styles.amountInput}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor="#CED4DA"
              value={amountStr}
              onChangeText={setAmountStr}
              autoFocus
            />
          </View>

          {/* Account Selector */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Account</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {accounts.map((acc) => (
                <TouchableOpacity
                  key={acc.id}
                  style={[
                    styles.chip,
                    selectedAccount?.id === acc.id && styles.chipActive,
                  ]}
                  onPress={() => setSelectedAccount(acc)}>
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

          {/* Category Selector */}
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Category</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {filteredCategories.map((cat) => (
                <TouchableOpacity
                  key={cat.id}
                  style={[
                    styles.chip,
                    selectedCategory?.id === cat.id && styles.chipActive,
                  ]}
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
          </View>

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
    paddingBottom: 100,
  },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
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
    marginBottom: 20,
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
    padding: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    marginBottom: 20,
  },
  currencySymbol: {
    fontSize: 32,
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
  sectionLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6C757D',
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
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
