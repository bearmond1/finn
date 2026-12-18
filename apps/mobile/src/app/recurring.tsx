import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { CategoryTreeModal } from '@/components/category-tree-modal';
import { DateTimePickerModal } from '@/components/date-time-picker-modal';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import {
  approveRecurringOccurrence,
  buildCategoryPathMap,
  createRecurringTransaction,
  deleteRecurringTransaction,
  filterCategoriesByType,
  formatRecurrenceSummary,
  getCurrentDateString,
  getDefaultCategory,
  getLastActiveAccount,
  getSystemTimezoneString,
  isRecurringOccurrenceDueNow,
  listAccounts,
  listCategories,
  listRecurringSeriesHistory,
  listRecurringTransactions,
  listTopUsedCategories,
  listTransactionsByRecurring,
  processAutoSubmitRecurring,
  shiftNextAndAlterSchedule,
  shiftNextAndKeepSchedule,
  skipRecurringOccurrence,
  updateRecurringTransaction,
} from '@/db/repo';
import {
  Account,
  Category,
  RecurringFrequency,
  RecurringTransaction,
  Transaction,
  TransactionType,
} from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { formatMoney, isPrefilledZero } from '@/utils/format';

const FREQUENCIES: Array<{ key: RecurringFrequency; label: string }> = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
  { key: 'yearly', label: 'Yearly' },
];

type PickerIntent =
  | { kind: 'formDate' }
  | { kind: 'formTime' }
  | { kind: 'shiftAlter'; rule: RecurringTransaction }
  | { kind: 'shiftKeep'; rule: RecurringTransaction }
  | null;

export default function RecurringTransactionsScreen() {
  const params = useLocalSearchParams<{
    prefillOpen?: string;
    prefillNonce?: string;
    prefillType?: string;
    prefillAmount?: string;
    prefillAccountId?: string;
    prefillToAccountId?: string;
    prefillCategoryId?: string;
    prefillPayee?: string;
    prefillNote?: string;
    prefillStartDate?: string;
    prefillTime?: string;
  }>();
  const lastPrefillKeyRef = useRef<string | null>(null);
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 40 : 0);

  const [rules, setRules] = useState<RecurringTransaction[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  // Detail / Shift Action Sheet
  const [selectedRule, setSelectedRule] = useState<RecurringTransaction | null>(null);
  const [seriesHistory, setSeriesHistory] = useState<RecurringTransaction[]>([]);
  const [ruleTransactions, setRuleTransactions] = useState<Transaction[]>([]);

  // Create / Edit Form Sheet
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingRule, setEditingRule] = useState<RecurringTransaction | null>(null);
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

  // Shared Date / Time Picker Modal
  const [pickerIntent, setPickerIntent] = useState<PickerIntent>(null);

  const loadAll = useCallback(() => {
    try {
      processAutoSubmitRecurring();
      const allRules = listRecurringTransactions(true);
      setRules(allRules);
      const accs = listAccounts(false);
      setAccounts(accs);
      const cats = listCategories(false);
      setCategories(cats);

      if (selectedRule) {
        const refreshed = allRules.find((r) => r.id === selectedRule.id) || null;
        setSelectedRule(refreshed);
        if (refreshed) {
          setSeriesHistory(listRecurringSeriesHistory(refreshed.series_id));
          setRuleTransactions(listTransactionsByRecurring(refreshed.id, refreshed.series_id));
        } else {
          setRuleTransactions([]);
        }
      }
    } catch (e) {
      console.error('Error loading recurring transactions:', e);
    }
  }, [selectedRule]);

  useFocusEffect(
    useCallback(() => {
      loadAll();
    }, [loadAll])
  );

  const openCreateModal = useCallback(
    (prefill?: {
      type?: TransactionType;
      amountStr?: string;
      accountId?: string;
      toAccountId?: string;
      categoryId?: string;
      payee?: string;
      note?: string;
      startDate?: string;
      scheduledTime?: string;
    }) => {
      const accs = accounts.length > 0 ? accounts : listAccounts(false);
      const cats = categories.length > 0 ? categories : listCategories(false);
      const initType: TransactionType =
        prefill?.type === 'income' || prefill?.type === 'transfer' || prefill?.type === 'expense'
          ? prefill.type
          : 'expense';

      const initAcc =
        (prefill?.accountId ? accs.find((a) => a.id === prefill.accountId) : null) ||
        getLastActiveAccount() ||
        accs[0] ||
        null;

      const initToAcc =
        initType === 'transfer' && initAcc
          ? (prefill?.toAccountId
              ? accs.find(
                  (a) =>
                    a.id === prefill.toAccountId &&
                    a.id !== initAcc.id &&
                    a.currency === initAcc.currency
                )
              : null) ||
            accs.find((a) => a.id !== initAcc.id && a.currency === initAcc.currency) ||
            null
          : null;

      const validCats = filterCategoriesByType(cats, initType);
      const initCat =
        initType === 'transfer'
          ? null
          : (prefill?.categoryId ? validCats.find((c) => c.id === prefill.categoryId) : null) ||
            getDefaultCategory(initType) ||
            validCats[0] ||
            null;

      const initStartDate =
        prefill?.startDate && /^\d{4}-\d{2}-\d{2}$/.test(prefill.startDate)
          ? prefill.startDate
          : getCurrentDateString();
      const initTime =
        prefill?.scheduledTime && /^\d{2}:\d{2}/.test(prefill.scheduledTime)
          ? `${prefill.scheduledTime.slice(0, 5)}:00`
          : '09:00:00';

      setEditingRule(null);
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
      setEditorVisible(true);
    },
    [accounts, categories]
  );

  // Auto-open creation sheet if navigated from Transaction Details or Add Transaction with prefill params
  useEffect(() => {
    const shouldOpen = Boolean(params.prefillOpen === '1' || params.prefillAmount);
    if (!shouldOpen) return;
    const key =
      params.prefillNonce ||
      `${params.prefillType || ''}|${params.prefillAmount || ''}|${params.prefillAccountId || ''}|${params.prefillPayee || ''}`;
    if (lastPrefillKeyRef.current === key) return;
    lastPrefillKeyRef.current = key;
    openCreateModal({
      type: params.prefillType as TransactionType | undefined,
      amountStr: params.prefillAmount,
      accountId: params.prefillAccountId,
      toAccountId: params.prefillToAccountId,
      categoryId: params.prefillCategoryId,
      payee: params.prefillPayee,
      note: params.prefillNote,
      startDate: params.prefillStartDate,
      scheduledTime: params.prefillTime,
    });
  }, [openCreateModal, params]);

  const openEditModal = (rule: RecurringTransaction) => {
    const acc = accounts.find((a) => a.id === rule.account_id) || null;
    const toAcc = rule.to_account_id
      ? accounts.find((a) => a.id === rule.to_account_id) || null
      : null;
    const validCats = filterCategoriesByType(categories, rule.type);
    const cat = rule.category_id
      ? validCats.find((c) => c.id === rule.category_id) || getDefaultCategory(rule.type)
      : getDefaultCategory(rule.type);

    setSelectedRule(null);
    setEditingRule(rule);
    setType(rule.type);
    setAmountStr(String(rule.amount));
    setSelectedAccount(acc);
    setToAccount(toAcc);
    setSelectedCategory(rule.type === 'transfer' ? null : cat);
    setTopCategories(listTopUsedCategories(rule.type, 8));
    setFrequency(rule.frequency);
    setIntervalStr(String(rule.interval_count || 1));
    setStartDate(rule.effective_next_date);
    setHasSpecificTime(Boolean(rule.scheduled_time));
    setScheduledTime(rule.scheduled_time || '09:00:00');
    setAutoSubmit(rule.auto_submit);
    setPayee(rule.payee || '');
    setNote(rule.note || '');
    setEditorVisible(true);
  };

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

  const handleSaveForm = () => {
    const amount = parseFloat(amountStr.replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) {
      Alert.alert('Invalid Amount', 'Enter a positive amount.');
      return;
    }
    if (!selectedAccount) {
      Alert.alert('Account Required', 'Select an account.');
      return;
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
        createRecurringTransaction({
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
      }
      setEditorVisible(false);
      loadAll();
    } catch (e: any) {
      Alert.alert('Could Not Save', e.message || 'Failed to save recurring transaction.');
    }
  };

  const openRuleActions = (rule: RecurringTransaction) => {
    setSelectedRule(rule);
    setSeriesHistory(listRecurringSeriesHistory(rule.series_id));
    setRuleTransactions(listTransactionsByRecurring(rule.id, rule.series_id));
  };

  const handleDeleteRule = (rule: RecurringTransaction) => {
    Alert.alert(
      'Delete Recurring Schedule',
      'Delete this recurring schedule? Past recorded transactions will remain untouched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            deleteRecurringTransaction(rule.id);
            setSelectedRule(null);
            loadAll();
          },
        },
      ]
    );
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

  const activeRules = useMemo(() => rules.filter((r) => r.active), [rules]);
  const inactiveRules = useMemo(() => rules.filter((r) => !r.active), [rules]);

  const pickerInitialDate =
    pickerIntent?.kind === 'shiftAlter' || pickerIntent?.kind === 'shiftKeep'
      ? pickerIntent.rule.effective_next_date
      : startDate;

  const pickerTitle =
    pickerIntent?.kind === 'shiftAlter'
      ? 'Shift Next Payment & Alter Schedule'
      : pickerIntent?.kind === 'shiftKeep'
        ? 'Shift Next Payment & Keep Schedule'
        : pickerIntent?.kind === 'formTime'
          ? 'Recurring Time'
          : 'Next Payment Date';

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <View style={styles.container}>
        {/* Top Action Bar */}
        <View style={styles.headerRow}>
          <View>
            <Text style={styles.subtitle}>
              {activeRules.length} active schedule{activeRules.length === 1 ? '' : 's'}
            </Text>
          </View>
          <TouchableOpacity style={styles.addBtn} onPress={() => openCreateModal()}>
            <Text style={styles.addBtnText}>+ New Recurring</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          ref={magnetic.scrollRef}
          {...magnetic.scrollProps}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: magnetic.spacerHeight },
          ]}>
          {activeRules.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyIcon}>↻</Text>
              <Text style={styles.emptyTitle}>No recurring transactions yet</Text>
              <Text style={styles.emptySub}>
                Automate subscriptions, rent, or salary with auto-submit or manual approval.
              </Text>
            </View>
          ) : (
            activeRules.map((rule) => {
              const isIncome = rule.type === 'income';
              const isTransfer = rule.type === 'transfer';
              const sign = isIncome ? '+' : isTransfer ? '⇄' : '-';
              const amountColor = isIncome ? '#2E7D32' : isTransfer ? '#1565C0' : '#D32F2F';
              const waitingNow =
                !rule.auto_submit &&
                isRecurringOccurrenceDueNow(
                  rule.effective_next_date,
                  rule.scheduled_time,
                  rule.end_date
                );

              return (
                <TouchableOpacity
                  key={rule.id}
                  activeOpacity={0.75}
                  style={[styles.ruleCard, waitingNow && styles.ruleCardDue]}
                  onPress={() => openRuleActions(rule)}>
                  <View style={styles.ruleTop}>
                    <View style={styles.ruleLeft}>
                      <View style={styles.iconBox}>
                        <Text style={styles.iconText}>
                          {isTransfer ? '⇄' : rule.category_icon || '↻'}
                        </Text>
                      </View>
                      <View style={styles.ruleInfo}>
                        <Text style={styles.ruleTitle} numberOfLines={1}>
                          {rule.payee ||
                            (isTransfer && rule.to_account_name
                              ? `Transfer to ${rule.to_account_name}`
                              : rule.category_name || 'Recurring')}
                        </Text>
                        <Text style={styles.ruleMeta} numberOfLines={1}>
                          {formatRecurrenceSummary(rule)} • {rule.account_name}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.ruleRight}>
                      <Text style={[styles.ruleAmount, { color: amountColor }]}>
                        {sign} {rule.currency} {formatMoney(rule.amount)}
                      </Text>
                      <View
                        style={[
                          styles.modeBadge,
                          rule.auto_submit ? styles.modeBadgeAuto : styles.modeBadgeApproval,
                        ]}>
                        <Text
                          style={[
                            styles.modeBadgeText,
                            rule.auto_submit
                              ? styles.modeBadgeTextAuto
                              : styles.modeBadgeTextApproval,
                          ]}>
                          {rule.auto_submit ? 'Auto-submit' : 'Approval'}
                        </Text>
                      </View>
                    </View>
                  </View>

                  <View style={styles.ruleFooter}>
                    <Text style={[styles.nextDateText, waitingNow && styles.nextDateTextDue]}>
                      {waitingNow
                        ? `Waiting for approval (${rule.effective_next_date})`
                        : `Next: ${rule.effective_next_date}`}
                      {rule.next_override_date ? ` (shifted from ${rule.next_due_date})` : ''}
                    </Text>
                    <Text style={styles.manageHint}>Shift / Edit ›</Text>
                  </View>
                </TouchableOpacity>
              );
            })
          )}

          {inactiveRules.length > 0 && (
            <View style={styles.historySection}>
              <TouchableOpacity
                style={styles.historyToggle}
                onPress={() => setShowHistory((v) => !v)}>
                <Text style={styles.historyToggleText}>
                  {showHistory ? '▾' : '▸'} Previous / Paused Schedules ({inactiveRules.length})
                </Text>
              </TouchableOpacity>

              {showHistory &&
                inactiveRules.map((rule) => (
                  <TouchableOpacity
                    key={rule.id}
                    style={[styles.ruleCard, styles.ruleCardInactive]}
                    onPress={() => openRuleActions(rule)}>
                    <View style={styles.ruleTop}>
                      <View style={styles.ruleInfo}>
                        <Text style={styles.ruleTitle}>
                          {rule.payee || rule.category_name || rule.type} ({rule.currency}{' '}
                          {formatMoney(rule.amount)})
                        </Text>
                        <Text style={styles.ruleMeta}>
                          {formatRecurrenceSummary(rule)} • From {rule.anchor_date}
                          {rule.end_date ? ` → Ended ${rule.end_date}` : ' • Paused'}
                        </Text>
                      </View>
                      <Text style={styles.chevron}>›</Text>
                    </View>
                  </TouchableOpacity>
                ))}
            </View>
          )}
        </ScrollView>
      </View>

      {/* Rule Details & Schedule-Shifting Sheet */}
      <KeyboardSheetModal
        visible={selectedRule !== null && pickerIntent === null}
        onClose={() => setSelectedRule(null)}
        maxHeightRatio={0.9}>
        {selectedRule && (
          <MagneticModalScrollView>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle} numberOfLines={1}>
                {selectedRule.payee || selectedRule.category_name || 'Recurring Schedule'}
              </Text>
              <TouchableOpacity
                onPress={() => setSelectedRule(null)}
                style={styles.closeBtn}>
                <Text style={styles.closeBtnText}>Close</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.summaryBox}>
              <Text style={styles.summaryAmount}>
                {selectedRule.currency} {formatMoney(selectedRule.amount)} (
                {selectedRule.type.toUpperCase()})
              </Text>
              <Text style={styles.summaryLine}>
                Account: {selectedRule.account_name}
                {selectedRule.to_account_name ? ` → ${selectedRule.to_account_name}` : ''}
              </Text>
              <Text style={styles.summaryLine}>
                Schedule: {formatRecurrenceSummary(selectedRule)} (anchor {selectedRule.anchor_date})
              </Text>
              <Text style={styles.summaryLine}>
                Next payment: {selectedRule.effective_next_date}
                {selectedRule.next_override_date
                  ? ` (one-time shift from ${selectedRule.next_due_date})`
                  : ''}
              </Text>
              <Text style={styles.summaryLine}>
                Mode:{' '}
                {selectedRule.auto_submit
                  ? 'Auto-submitted when due'
                  : selectedRule.scheduled_time
                    ? `Requires approval at ${selectedRule.scheduled_time.slice(0, 5)}`
                    : 'Requires approval (waits entire day)'}
              </Text>
              {selectedRule.end_date && (
                <Text style={styles.summaryLine}>End date: {selectedRule.end_date}</Text>
              )}
            </View>

            {selectedRule.active &&
              !selectedRule.auto_submit &&
              isRecurringOccurrenceDueNow(
                selectedRule.effective_next_date,
                selectedRule.scheduled_time,
                selectedRule.end_date
              ) && (
                <View style={styles.dueActionsRow}>
                  <TouchableOpacity
                    style={styles.approveActionBtn}
                    onPress={() => {
                      approveRecurringOccurrence(selectedRule.id);
                      setSelectedRule(null);
                      loadAll();
                    }}>
                    <Text style={styles.approveActionText}>✓ Approve Today</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.skipActionBtn}
                    onPress={() => {
                      skipRecurringOccurrence(selectedRule.id);
                      setSelectedRule(null);
                      loadAll();
                    }}>
                    <Text style={styles.skipActionText}>Skip Once</Text>
                  </TouchableOpacity>
                </View>
              )}

            {selectedRule.active && (
              <View style={styles.shiftGroup}>
                <Text style={styles.groupLabel}>Shift Schedule</Text>

                <TouchableOpacity
                  style={styles.shiftAlterBtn}
                  onPress={() =>
                    setPickerIntent({ kind: 'shiftAlter', rule: selectedRule })
                  }>
                  <Text style={styles.shiftAlterTitle}>
                    Shift next payment to & alter schedule
                  </Text>
                  <Text style={styles.shiftAlterSub}>
                    Closes current schedule with end date and starts new schedule on chosen date
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.shiftKeepBtn}
                  onPress={() =>
                    setPickerIntent({ kind: 'shiftKeep', rule: selectedRule })
                  }>
                  <Text style={styles.shiftKeepTitle}>
                    Shift next payment & keep schedule
                  </Text>
                  <Text style={styles.shiftKeepSub}>
                    Moves only the upcoming payment; future payments stay on original cadence
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {seriesHistory.length > 1 && (
              <View style={styles.seriesBox}>
                <Text style={styles.groupLabel}>
                  Schedule History ({seriesHistory.length} versions)
                </Text>
                {seriesHistory.map((ver) => (
                  <Text key={ver.id} style={styles.seriesItem}>
                    • {ver.anchor_date} → {ver.end_date ? ver.end_date : 'Active'} (
                    {formatRecurrenceSummary(ver)})
                  </Text>
                ))}
              </View>
            )}

            <View style={styles.manageRow}>
              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={() => openEditModal(selectedRule)}>
                <Text style={styles.secondaryBtnText}>Edit Rule</Text>
              </TouchableOpacity>

              {!selectedRule.end_date && (
                <TouchableOpacity
                  style={styles.secondaryBtn}
                  onPress={() => {
                    updateRecurringTransaction(selectedRule.id, {
                      active: !selectedRule.active,
                    });
                    setSelectedRule(null);
                    loadAll();
                  }}>
                  <Text style={styles.secondaryBtnText}>
                    {selectedRule.active ? 'Pause' : 'Resume'}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.dangerBtn}
                onPress={() => handleDeleteRule(selectedRule)}>
                <Text style={styles.dangerBtnText}>Delete</Text>
              </TouchableOpacity>
            </View>

            {/* Recorded Transactions for this Recurring Schedule */}
            <View style={styles.ruleTxnsSection}>
              <Text style={styles.groupLabel}>
                Recorded Transactions ({ruleTransactions.length})
              </Text>
              {ruleTransactions.length === 0 ? (
                <Text style={styles.ruleTxnsEmpty}>
                  No transactions recorded from this schedule yet.
                </Text>
              ) : (
                <View style={styles.ruleTxnsList}>
                  {ruleTransactions.map((t) => {
                    const tIsIncome = t.type === 'income';
                    const tIsTransfer = t.type === 'transfer';
                    const tSign = tIsIncome ? '+' : tIsTransfer ? '⇄' : '-';
                    const tColor = tIsIncome ? '#2E7D32' : tIsTransfer ? '#1565C0' : '#D32F2F';
                    return (
                      <TouchableOpacity
                        key={t.id}
                        activeOpacity={0.7}
                        style={styles.ruleTxnRow}
                        onPress={() => {
                          setSelectedRule(null);
                          router.push(`/transaction/${t.id}` as any);
                        }}>
                        <View style={styles.ruleTxnLeft}>
                          <Text style={styles.ruleTxnIcon}>
                            {tIsTransfer ? '⇄' : t.category_icon || '📦'}
                          </Text>
                          <View style={styles.ruleTxnInfo}>
                            <Text style={styles.ruleTxnTitle} numberOfLines={1}>
                              {t.payee || t.category_name || t.type}
                            </Text>
                            <Text style={styles.ruleTxnMeta} numberOfLines={1}>
                              {t.date}
                              {t.time ? ` ${t.time.slice(0, 5)}` : ''} • {t.account_name}
                            </Text>
                          </View>
                        </View>
                        <View style={styles.ruleTxnRight}>
                          <Text style={[styles.ruleTxnAmount, { color: tColor }]}>
                            {tSign} {t.currency} {formatMoney(Number(t.amount))}
                          </Text>
                          <Text style={styles.chevron}>›</Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>
          </MagneticModalScrollView>
        )}
      </KeyboardSheetModal>

      {/* Create / Edit Recurring Modal */}
      <KeyboardSheetModal
        visible={editorVisible && pickerIntent === null && !treeVisible}
        onClose={() => setEditorVisible(false)}
        maxHeightRatio={0.94}>
        <View style={styles.sheetHeader}>
          <Text style={styles.sheetTitle}>
            {editingRule ? 'Edit Recurring' : 'New Recurring Transaction'}
          </Text>
          <TouchableOpacity
            onPress={() => setEditorVisible(false)}
            style={styles.closeBtn}>
            <Text style={styles.closeBtnText}>Close</Text>
          </TouchableOpacity>
        </View>

        <MagneticModalScrollView>
          {/* Type Switcher */}
          <View style={styles.typeSwitcher}>
            {(['expense', 'income', 'transfer'] as TransactionType[]).map((t) => (
              <TouchableOpacity
                key={t}
                style={[styles.typeBtn, type === t && styles.typeBtnActive]}
                onPress={() => handleFormTypeChange(t)}>
                <Text style={[styles.typeBtnText, type === t && styles.typeBtnTextActive]}>
                  {t.toUpperCase()}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Amount */}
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

          {/* Account */}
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

          {/* To Account or Category */}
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

              <TouchableOpacity
                style={styles.treeBtn}
                onPress={() => setTreeVisible(true)}>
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

          {/* Frequency & Interval */}
          <Text style={styles.fieldLabel}>Repeat Frequency</Text>
          <View style={styles.freqRow}>
            {FREQUENCIES.map((f) => (
              <TouchableOpacity
                key={f.key}
                style={[styles.freqChip, frequency === f.key && styles.freqChipActive]}
                onPress={() => setFrequency(f.key)}>
                <Text
                  style={[
                    styles.freqChipText,
                    frequency === f.key && styles.freqChipTextActive,
                  ]}>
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

            {!editingRule && (
              <View style={styles.col}>
                <Text style={styles.fieldLabel}>First Payment Date</Text>
                <TouchableOpacity
                  style={styles.pickerBtn}
                  onPress={() => setPickerIntent({ kind: 'formDate' })}>
                  <Text style={styles.pickerBtnText}>{startDate} ▾</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* Optional Time */}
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

            {hasSpecificTime && (
              <TouchableOpacity
                style={styles.timeSelectBtn}
                onPress={() => setPickerIntent({ kind: 'formTime' })}>
                <Text style={styles.timeSelectBtnText}>
                  ⏰ Scheduled Time: {scheduledTime.slice(0, 5)} (Tap to change)
                </Text>
              </TouchableOpacity>
            )}
          </View>

          {/* Auto-Submit vs Require Approval */}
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

          {/* Payee & Note */}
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
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={() => setEditorVisible(false)}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.saveBtn} onPress={handleSaveForm}>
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
          setEditorVisible(false);
          router.push('/categories' as any);
        }}
      />

      <DateTimePickerModal
        visible={pickerIntent !== null}
        date={pickerInitialDate}
        time={scheduledTime}
        title={pickerTitle}
        mode={pickerIntent?.kind === 'formTime' ? 'time' : 'date'}
        futurePresets={pickerIntent?.kind !== 'formTime'}
        onConfirm={(val) => {
          const currentIntent = pickerIntent;
          setPickerIntent(null);
          if (!currentIntent) return;

          if (currentIntent.kind === 'formDate') {
            setStartDate(val.date);
          } else if (currentIntent.kind === 'formTime') {
            setScheduledTime(val.time);
          } else if (currentIntent.kind === 'shiftAlter') {
            try {
              const created = shiftNextAndAlterSchedule(currentIntent.rule.id, val.date);
              setSelectedRule(created);
              setSeriesHistory(listRecurringSeriesHistory(created.series_id));
              loadAll();
            } catch (e: any) {
              Alert.alert('Shift Failed', e.message || 'Could not shift schedule.');
            }
          } else if (currentIntent.kind === 'shiftKeep') {
            try {
              const updated = shiftNextAndKeepSchedule(currentIntent.rule.id, val.date);
              setSelectedRule(updated);
              loadAll();
            } catch (e: any) {
              Alert.alert('Shift Failed', e.message || 'Could not shift next payment.');
            }
          }
        }}
        onClose={() => setPickerIntent(null)}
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
    paddingHorizontal: 20,
    paddingTop: 14,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  subtitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6C757D',
  },
  addBtn: {
    backgroundColor: '#007AFF',
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 18,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  scrollContent: {
    gap: 12,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 56,
    paddingHorizontal: 24,
  },
  emptyIcon: {
    fontSize: 44,
    color: '#007AFF',
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#212529',
  },
  emptySub: {
    fontSize: 14,
    color: '#868E96',
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 20,
  },
  ruleCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 15,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    gap: 10,
  },
  ruleCardDue: {
    borderColor: '#007AFF',
    backgroundColor: '#F4F9FF',
  },
  ruleCardInactive: {
    opacity: 0.7,
  },
  ruleTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ruleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  iconText: {
    fontSize: 20,
  },
  ruleInfo: {
    flex: 1,
  },
  ruleTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  ruleMeta: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  ruleRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  ruleAmount: {
    fontSize: 15,
    fontWeight: '700',
  },
  modeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  modeBadgeAuto: {
    backgroundColor: '#E8F5E9',
  },
  modeBadgeApproval: {
    backgroundColor: '#FFF3E0',
  },
  modeBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  modeBadgeTextAuto: {
    color: '#2E7D32',
  },
  modeBadgeTextApproval: {
    color: '#E65100',
  },
  ruleFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#F1F3F5',
    paddingTop: 8,
  },
  nextDateText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#495057',
    flex: 1,
  },
  nextDateTextDue: {
    color: '#007AFF',
    fontWeight: '700',
  },
  manageHint: {
    fontSize: 12,
    fontWeight: '600',
    color: '#007AFF',
  },
  historySection: {
    marginTop: 8,
    gap: 8,
  },
  historyToggle: {
    paddingVertical: 8,
  },
  historyToggleText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6C757D',
  },
  chevron: {
    fontSize: 20,
    color: '#ADB5BD',
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    gap: 10,
  },
  sheetTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: '#212529',
    flex: 1,
  },
  closeBtn: {
    backgroundColor: '#F1F3F5',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  summaryBox: {
    backgroundColor: '#F8F9FA',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    gap: 4,
    marginBottom: 14,
  },
  summaryAmount: {
    fontSize: 20,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 4,
  },
  summaryLine: {
    fontSize: 13,
    color: '#495057',
  },
  dueActionsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  approveActionBtn: {
    flex: 2,
    backgroundColor: '#2E7D32',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  approveActionText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  skipActionBtn: {
    flex: 1,
    backgroundColor: '#F1F3F5',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  skipActionText: {
    color: '#495057',
    fontWeight: '600',
    fontSize: 14,
  },
  shiftGroup: {
    gap: 10,
    marginBottom: 14,
  },
  groupLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
  },
  shiftAlterBtn: {
    backgroundColor: '#E7F1FF',
    borderWidth: 1,
    borderColor: '#007AFF',
    borderRadius: 14,
    padding: 13,
  },
  shiftAlterTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0056B3',
  },
  shiftAlterSub: {
    fontSize: 12,
    color: '#495057',
    marginTop: 3,
  },
  shiftKeepBtn: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#CED4DA',
    borderRadius: 14,
    padding: 13,
  },
  shiftKeepTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#212529',
  },
  shiftKeepSub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 3,
  },
  seriesBox: {
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    padding: 12,
    gap: 4,
    marginBottom: 14,
  },
  seriesItem: {
    fontSize: 12,
    color: '#495057',
  },
  manageRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: '#E9ECEF',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
  },
  dangerBtn: {
    flex: 1,
    backgroundColor: '#FFEBEE',
    borderWidth: 1,
    borderColor: '#FFCDD2',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  dangerBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#C62828',
  },
  ruleTxnsSection: {
    marginTop: 14,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#E9ECEF',
    gap: 8,
  },
  ruleTxnsEmpty: {
    fontSize: 13,
    color: '#868E96',
    paddingVertical: 8,
  },
  ruleTxnsList: {
    gap: 8,
  },
  ruleTxnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    gap: 8,
  },
  ruleTxnLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 10,
  },
  ruleTxnIcon: {
    fontSize: 18,
  },
  ruleTxnInfo: {
    flex: 1,
  },
  ruleTxnTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
  },
  ruleTxnMeta: {
    fontSize: 11,
    color: '#6C757D',
    marginTop: 2,
  },
  ruleTxnRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  ruleTxnAmount: {
    fontSize: 14,
    fontWeight: '700',
  },
  typeSwitcher: {
    flexDirection: 'row',
    backgroundColor: '#E9ECEF',
    borderRadius: 12,
    padding: 3,
    marginBottom: 6,
  },
  typeBtn: {
    flex: 1,
    paddingVertical: 9,
    alignItems: 'center',
    borderRadius: 9,
  },
  typeBtnActive: {
    backgroundColor: '#FFFFFF',
  },
  typeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6C757D',
  },
  typeBtnTextActive: {
    color: '#212529',
    fontWeight: '700',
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
    paddingVertical: 11,
    paddingHorizontal: 12,
    fontSize: 15,
    color: '#212529',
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
    borderRadius: 18,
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
  treeBtn: {
    marginTop: 8,
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#CED4DA',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  treeBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
  },
  helperText: {
    fontSize: 13,
    color: '#868E96',
  },
  freqRow: {
    flexDirection: 'row',
    gap: 8,
  },
  freqChip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DEE2E6',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
  },
  freqChipActive: {
    backgroundColor: '#212529',
    borderColor: '#212529',
  },
  freqChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#495057',
  },
  freqChipTextActive: {
    color: '#FFFFFF',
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
    paddingVertical: 12,
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  pickerBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#007AFF',
  },
  switchCard: {
    marginTop: 12,
    backgroundColor: '#F8F9FA',
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    gap: 8,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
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
