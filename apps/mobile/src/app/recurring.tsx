import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';

import { DateTimePickerModal } from '@/components/date-time-picker-modal';
import { RecurringDetailSheet } from '@/components/recurring/recurring-detail-sheet';
import {
  RecurringEditorModal,
  type RecurringPrefill,
} from '@/components/recurring/recurring-editor-modal';
import { RecurringRuleCard } from '@/components/recurring/recurring-rule-card';
import {
  approveRecurringOccurrence,
  deleteRecurringTransaction,
  listAccounts,
  listCategories,
  listRecurringSeriesHistory,
  listRecurringTransactions,
  listTransactionsByRecurring,
  processAutoSubmitRecurring,
  shiftNextAndAlterSchedule,
  shiftNextAndKeepSchedule,
  skipRecurringOccurrence,
  updateRecurringTransaction,
} from '@/db/repo';
import type {
  Account,
  Category,
  RecurringTransaction,
  Transaction,
  TransactionType,
} from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { getErrorMessage } from '@/utils/errors';

type ShiftIntent =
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
    prefillSourceTransactionId?: string;
  }>();
  const lastPrefillKeyRef = useRef<string | null>(null);
  const selectedRuleIdRef = useRef<string | null>(null);
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 40 : 0);

  const [rules, setRules] = useState<RecurringTransaction[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);

  // Detail sheet state
  const [selectedRule, setSelectedRule] = useState<RecurringTransaction | null>(null);
  const [seriesHistory, setSeriesHistory] = useState<RecurringTransaction[]>([]);
  const [ruleTransactions, setRuleTransactions] = useState<Transaction[]>([]);

  // Editor modal state
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingRule, setEditingRule] = useState<RecurringTransaction | null>(null);
  const [editorPrefill, setEditorPrefill] = useState<RecurringPrefill | null>(null);

  // Shift date picker
  const [shiftIntent, setShiftIntent] = useState<ShiftIntent>(null);

  const selectRule = useCallback((rule: RecurringTransaction | null) => {
    selectedRuleIdRef.current = rule?.id ?? null;
    setSelectedRule(rule);
    if (rule) {
      setSeriesHistory(listRecurringSeriesHistory(rule.series_id));
      setRuleTransactions(listTransactionsByRecurring(rule.id, rule.series_id));
    } else {
      setSeriesHistory([]);
      setRuleTransactions([]);
    }
  }, []);

  // Stable loadAll with [] deps prevents useFocusEffect infinite query loop when detail sheet opens
  const loadAll = useCallback(() => {
    try {
      processAutoSubmitRecurring();
      const allRules = listRecurringTransactions(true);
      setRules(allRules);
      setAccounts(listAccounts(false));
      setCategories(listCategories(false));

      const openId = selectedRuleIdRef.current;
      if (openId) {
        const refreshed = allRules.find((r) => r.id === openId) || null;
        selectedRuleIdRef.current = refreshed?.id ?? null;
        setSelectedRule(refreshed);
        if (refreshed) {
          setSeriesHistory(listRecurringSeriesHistory(refreshed.series_id));
          setRuleTransactions(listTransactionsByRecurring(refreshed.id, refreshed.series_id));
        } else {
          setSeriesHistory([]);
          setRuleTransactions([]);
        }
      }
    } catch (e) {
      console.error('Error loading recurring transactions:', e);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadAll();
    }, [loadAll])
  );

  useEffect(() => {
    const shouldOpen = Boolean(params.prefillOpen === '1' || params.prefillAmount);
    if (!shouldOpen) return;
    const key =
      params.prefillNonce ||
      `${params.prefillType || ''}|${params.prefillAmount || ''}|${params.prefillAccountId || ''}|${params.prefillPayee || ''}`;
    if (lastPrefillKeyRef.current === key) return;
    lastPrefillKeyRef.current = key;

    setEditingRule(null);
    setEditorPrefill({
      type: params.prefillType as TransactionType | undefined,
      amountStr: params.prefillAmount,
      accountId: params.prefillAccountId,
      toAccountId: params.prefillToAccountId,
      categoryId: params.prefillCategoryId,
      payee: params.prefillPayee,
      note: params.prefillNote,
      startDate: params.prefillStartDate,
      scheduledTime: params.prefillTime,
      sourceTransactionId: params.prefillSourceTransactionId || undefined,
    });
    setEditorVisible(true);
  }, [params]);

  const handleDeleteRule = useCallback(
    (rule: RecurringTransaction) => {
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
              selectRule(null);
              loadAll();
            },
          },
        ]
      );
    },
    [loadAll, selectRule]
  );

  const activeRules = useMemo(() => rules.filter((r) => r.active), [rules]);
  const inactiveRules = useMemo(() => rules.filter((r) => !r.active), [rules]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <View style={styles.container}>
        <View style={styles.headerRow}>
          <Text style={styles.subtitle}>
            {activeRules.length} active schedule{activeRules.length === 1 ? '' : 's'}
          </Text>
          <Pressable
            style={styles.addBtn}
            onPress={() => {
              setEditingRule(null);
              setEditorPrefill(null);
              setEditorVisible(true);
            }}>
            <Text style={styles.addBtnText}>+ New Recurring</Text>
          </Pressable>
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
            activeRules.map((rule) => (
              <RecurringRuleCard key={rule.id} rule={rule} onPress={selectRule} />
            ))
          )}

          {inactiveRules.length > 0 ? (
            <View style={styles.historySection}>
              <Pressable
                style={styles.historyToggle}
                onPress={() => setShowHistory((v) => !v)}>
                <Text style={styles.historyToggleText}>
                  {showHistory ? '▾' : '▸'} Previous / Paused Schedules ({inactiveRules.length})
                </Text>
              </Pressable>

              {showHistory
                ? inactiveRules.map((rule) => (
                    <RecurringRuleCard key={rule.id} rule={rule} inactive onPress={selectRule} />
                  ))
                : null}
            </View>
          ) : null}
        </ScrollView>
      </View>

      <RecurringDetailSheet
        visible={shiftIntent === null}
        rule={selectedRule}
        seriesHistory={seriesHistory}
        ruleTransactions={ruleTransactions}
        onClose={() => selectRule(null)}
        onApprove={(rule) => {
          approveRecurringOccurrence(rule.id);
          selectRule(null);
          loadAll();
        }}
        onSkip={(rule) => {
          skipRecurringOccurrence(rule.id);
          selectRule(null);
          loadAll();
        }}
        onShiftAlter={(rule) => setShiftIntent({ kind: 'shiftAlter', rule })}
        onShiftKeep={(rule) => setShiftIntent({ kind: 'shiftKeep', rule })}
        onEdit={(rule) => {
          selectRule(null);
          setEditingRule(rule);
          setEditorPrefill(null);
          setEditorVisible(true);
        }}
        onToggleActive={(rule) => {
          updateRecurringTransaction(rule.id, { active: !rule.active });
          selectRule(null);
          loadAll();
        }}
        onDelete={handleDeleteRule}
        onOpenTransaction={(id) => {
          selectRule(null);
          router.push({ pathname: '/transaction/[id]', params: { id } });
        }}
      />

      <RecurringEditorModal
        visible={editorVisible}
        editingRule={editingRule}
        prefill={editorPrefill}
        accounts={accounts}
        categories={categories}
        onSaved={loadAll}
        onClose={() => setEditorVisible(false)}
        onManageCategories={() => router.push('/(tabs)/categories')}
      />

      <DateTimePickerModal
        visible={shiftIntent !== null}
        date={shiftIntent ? shiftIntent.rule.effective_next_date : ''}
        title={
          shiftIntent?.kind === 'shiftAlter'
            ? 'Shift Next Payment & Alter Schedule'
            : 'Shift Next Payment & Keep Schedule'
        }
        mode="date"
        futurePresets
        onConfirm={(val) => {
          const current = shiftIntent;
          setShiftIntent(null);
          if (!current) return;
          try {
            const nextRule =
              current.kind === 'shiftAlter'
                ? shiftNextAndAlterSchedule(current.rule.id, val.date)
                : shiftNextAndKeepSchedule(current.rule.id, val.date);
            selectRule(nextRule);
            loadAll();
          } catch (e: unknown) {
            Alert.alert('Shift Failed', getErrorMessage(e, 'Could not shift schedule.'));
          }
        }}
        onClose={() => setShiftIntent(null)}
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
    marginBottom: 6,
  },
  emptySub: {
    fontSize: 14,
    color: '#6C757D',
    textAlign: 'center',
    lineHeight: 20,
  },
  historySection: {
    marginTop: 8,
  },
  historyToggle: {
    paddingVertical: 10,
  },
  historyToggleText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6C757D',
  },
});
