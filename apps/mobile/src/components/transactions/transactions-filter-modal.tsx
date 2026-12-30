import React, { useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { DateTimePickerModal } from '@/components/date-time-picker-modal';
import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import { SheetHeader } from '@/components/ui/sheet-header';
import { getCurrentDateString, resolvePeriodWindows } from '@/db/repo';
import type { Account, Category, TransactionType } from '@/db/types';

export interface ExplorerFilterState {
  accountId?: string;
  categoryId?: string;
  type?: TransactionType;
  dateFrom?: string;
  dateTo?: string;
  minAmount?: number;
  maxAmount?: number;
}

interface TransactionsFilterModalProps {
  visible: boolean;
  value: ExplorerFilterState;
  accounts: Account[];
  categories: Category[];
  onApply: (next: ExplorerFilterState) => void;
  onOpenCategoryPicker: (currentType: TransactionType | undefined, onPicked: (catId: string | undefined) => void) => void;
  onClose: () => void;
}

function getLastMonthRange(now = new Date()): { from: string; to: string } {
  const prevMonthYear = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
  const prevMonthIdx = now.getMonth() === 0 ? 11 : now.getMonth() - 1;
  const start = new Date(prevMonthYear, prevMonthIdx, 1);
  const end = new Date(prevMonthYear, prevMonthIdx + 1, 0);
  return {
    from: getCurrentDateString(start),
    to: getCurrentDateString(end),
  };
}

export function TransactionsFilterModal({
  visible,
  value,
  accounts,
  categories,
  onApply,
  onOpenCategoryPicker,
  onClose,
}: TransactionsFilterModalProps) {
  const [draft, setDraft] = useState<ExplorerFilterState>(value);
  const [minText, setMinText] = useState('');
  const [maxText, setMaxText] = useState('');
  const [pickingDateField, setPickingDateField] = useState<'dateFrom' | 'dateTo' | null>(null);

  useEffect(() => {
    if (!visible) return;
    setDraft(value);
    setMinText(value.minAmount !== undefined ? String(value.minAmount) : '');
    setMaxText(value.maxAmount !== undefined ? String(value.maxAmount) : '');
  }, [visible, value]);

  const selectedCategory = draft.categoryId
    ? categories.find((c) => c.id === draft.categoryId) || null
    : null;

  const activeDatePreset = useMemo(() => {
    if (!draft.dateFrom && !draft.dateTo) return 'all';
    const w7 = resolvePeriodWindows({ preset: '7d' });
    if (draft.dateFrom === w7.currentStart && draft.dateTo === w7.currentEnd) return '7d';
    const w30 = resolvePeriodWindows({ preset: '30d' });
    if (draft.dateFrom === w30.currentStart && draft.dateTo === w30.currentEnd) return '30d';
    const wm = resolvePeriodWindows({ preset: 'this_month' });
    if (draft.dateFrom === wm.currentStart && draft.dateTo === wm.currentEnd) return 'this_month';
    const lm = getLastMonthRange();
    if (draft.dateFrom === lm.from && draft.dateTo === lm.to) return 'last_month';
    const wy = resolvePeriodWindows({ preset: 'this_year' });
    if (draft.dateFrom === wy.currentStart && draft.dateTo === wy.currentEnd) return 'this_year';
    return 'custom';
  }, [draft.dateFrom, draft.dateTo]);

  const applyDatePreset = (preset: 'all' | '7d' | '30d' | 'this_month' | 'last_month' | 'this_year') => {
    if (preset === 'all') {
      setDraft((prev) => ({ ...prev, dateFrom: undefined, dateTo: undefined }));
      return;
    }
    if (preset === 'last_month') {
      const r = getLastMonthRange();
      setDraft((prev) => ({ ...prev, dateFrom: r.from, dateTo: r.to }));
      return;
    }
    const win = resolvePeriodWindows({ preset });
    setDraft((prev) => ({ ...prev, dateFrom: win.currentStart, dateTo: win.currentEnd }));
  };

  const handleApply = () => {
    const parsedMin = minText.trim() ? Number(minText.replace(',', '.')) : undefined;
    const parsedMax = maxText.trim() ? Number(maxText.replace(',', '.')) : undefined;
    onApply({
      ...draft,
      minAmount: parsedMin !== undefined && Number.isFinite(parsedMin) ? parsedMin : undefined,
      maxAmount: parsedMax !== undefined && Number.isFinite(parsedMax) ? parsedMax : undefined,
    });
    onClose();
  };

  const handleReset = () => {
    setDraft({});
    setMinText('');
    setMaxText('');
  };

  return (
    <>
      <KeyboardSheetModal visible={visible} onClose={onClose} maxHeightRatio={0.88}>
        <SheetHeader
          title="Filter Transactions"
          rightAction={
            <Pressable hitSlop={8} style={styles.clearLink} onPress={handleReset}>
              <Text style={styles.clearLinkText}>Clear All</Text>
            </Pressable>
          }
          onClose={onClose}
        />

        <MagneticModalScrollView contentContainerStyle={styles.scrollBody}>
          {/* Type */}
          <Text style={styles.sectionLabel}>Type</Text>
          <View style={styles.chipsWrap}>
            {(
              [
                { key: undefined, label: 'All Types' },
                { key: 'expense', label: 'Expense' },
                { key: 'income', label: 'Income' },
                { key: 'transfer', label: 'Transfer' },
              ] as Array<{ key: TransactionType | undefined; label: string }>
            ).map((opt) => {
              const active = draft.type === opt.key;
              return (
                <Pressable
                  key={opt.label}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() =>
                    setDraft((prev) => ({
                      ...prev,
                      type: opt.key,
                      categoryId: opt.key === 'transfer' ? undefined : prev.categoryId,
                    }))
                  }>
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Account */}
          <Text style={styles.sectionLabel}>Account</Text>
          <View style={styles.chipsWrap}>
            <Pressable
              style={[styles.chip, !draft.accountId && styles.chipActive]}
              onPress={() => setDraft((prev) => ({ ...prev, accountId: undefined }))}>
              <Text style={[styles.chipText, !draft.accountId && styles.chipTextActive]}>
                All Accounts
              </Text>
            </Pressable>
            {accounts.map((acc) => {
              const active = draft.accountId === acc.id;
              return (
                <Pressable
                  key={acc.id}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => setDraft((prev) => ({ ...prev, accountId: acc.id }))}>
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {acc.icon || '💳'} {acc.name} ({acc.currency})
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Category */}
          {draft.type !== 'transfer' ? (
            <>
              <Text style={styles.sectionLabel}>Category (includes subcategories)</Text>
              <View style={styles.catRow}>
                <Pressable
                  style={styles.catPickerBtn}
                  onPress={() =>
                    onOpenCategoryPicker(draft.type, (catId) =>
                      setDraft((prev) => ({ ...prev, categoryId: catId }))
                    )
                  }>
                  <Text style={styles.catPickerText}>
                    {selectedCategory
                      ? `${selectedCategory.icon || '📦'} ${selectedCategory.name}`
                      : 'All Categories'}
                  </Text>
                  <Text style={styles.chevron}>›</Text>
                </Pressable>
                  {draft.categoryId ? (
                  <Pressable
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Clear category filter"
                    style={styles.clearCatBtn}
                    onPress={() => setDraft((prev) => ({ ...prev, categoryId: undefined }))}>
                    <Text style={styles.clearCatBtnText}>✕</Text>
                  </Pressable>
                ) : null}
              </View>
            </>
          ) : null}

          {/* Date Range */}
          <Text style={styles.sectionLabel}>Date Range</Text>
          <View style={styles.chipsWrap}>
            {(
              [
                { id: 'all', label: 'All Time' },
                { id: '7d', label: '7D' },
                { id: '30d', label: '30D' },
                { id: 'this_month', label: 'This Month' },
                { id: 'last_month', label: 'Last Month' },
                { id: 'this_year', label: 'This Year' },
              ] as const
            ).map((p) => {
              const active = activeDatePreset === p.id;
              return (
                <Pressable
                  key={p.id}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => applyDatePreset(p.id)}>
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>
                    {p.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.twoColRow}>
            <Pressable
              style={styles.dateBox}
              onPress={() => setPickingDateField('dateFrom')}>
              <Text style={styles.boxLabel}>From</Text>
              <Text style={styles.boxValue}>{draft.dateFrom || 'Any'}</Text>
            </Pressable>
            <Pressable
              style={styles.dateBox}
              onPress={() => setPickingDateField('dateTo')}>
              <Text style={styles.boxLabel}>To</Text>
              <Text style={styles.boxValue}>{draft.dateTo || 'Any'}</Text>
            </Pressable>
          </View>

          {/* Amount Range */}
          <Text style={styles.sectionLabel}>Amount Range</Text>
          <View style={styles.twoColRow}>
            <View style={styles.amountBox}>
              <Text style={styles.boxLabel}>Min Amount</Text>
              <TextInput
                style={styles.amountInput}
                value={minText}
                onChangeText={(t) => setMinText(t.replace(/[^0-9.,]/g, ''))}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor="#ADB5BD"
              />
            </View>
            <View style={styles.amountBox}>
              <Text style={styles.boxLabel}>Max Amount</Text>
              <TextInput
                style={styles.amountInput}
                value={maxText}
                onChangeText={(t) => setMaxText(t.replace(/[^0-9.,]/g, ''))}
                keyboardType="decimal-pad"
                placeholder="Any"
                placeholderTextColor="#ADB5BD"
              />
            </View>
          </View>
        </MagneticModalScrollView>

        <Pressable style={styles.applyBtn} onPress={handleApply}>
          <Text style={styles.applyBtnText}>Apply Filters</Text>
        </Pressable>
      </KeyboardSheetModal>

      <DateTimePickerModal
        visible={pickingDateField !== null}
        date={
          (pickingDateField === 'dateFrom' ? draft.dateFrom : draft.dateTo) ||
          getCurrentDateString()
        }
        mode="date"
        title={pickingDateField === 'dateFrom' ? 'Filter From Date' : 'Filter To Date'}
        onConfirm={(val) => {
          const field = pickingDateField;
          setPickingDateField(null);
          if (!field) return;
          setDraft((prev) => ({ ...prev, [field]: val.date }));
        }}
        onClose={() => setPickingDateField(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#212529',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  clearLink: {
    paddingVertical: 5,
    paddingHorizontal: 8,
  },
  clearLinkText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#DC3545',
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#495057',
  },
  scrollBody: {
    paddingBottom: 14,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
    marginTop: 12,
    marginBottom: 8,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingVertical: 7,
    paddingHorizontal: 11,
    borderRadius: 10,
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
  },
  chipActive: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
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
  catRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  catPickerBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DEE2E6',
    paddingVertical: 11,
    paddingHorizontal: 12,
  },
  catPickerText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
  },
  chevron: {
    fontSize: 18,
    color: '#868E96',
  },
  clearCatBtn: {
    width: 38,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearCatBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#495057',
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
  },
  dateBox: {
    flex: 1,
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DEE2E6',
    paddingVertical: 9,
    paddingHorizontal: 12,
  },
  amountBox: {
    flex: 1,
    backgroundColor: '#F8F9FA',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#DEE2E6',
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  boxLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#868E96',
    textTransform: 'uppercase',
  },
  boxValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#212529',
    marginTop: 3,
  },
  amountInput: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
    paddingVertical: 2,
    marginTop: 2,
  },
  applyBtn: {
    marginTop: 8,
    backgroundColor: '#007AFF',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  applyBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
