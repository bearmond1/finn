import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import { TransactionRow } from '@/components/transaction-row';
import { formatRecurrenceSummary, isRecurringOccurrenceDueNow } from '@/db/recurring-schedule';
import type { RecurringTransaction, Transaction } from '@/db/types';
import { formatMoney } from '@/utils/format';

interface RecurringDetailSheetProps {
  visible: boolean;
  rule: RecurringTransaction | null;
  seriesHistory: RecurringTransaction[];
  ruleTransactions: Transaction[];
  onClose: () => void;
  onApprove: (rule: RecurringTransaction) => void;
  onSkip: (rule: RecurringTransaction) => void;
  onShiftAlter: (rule: RecurringTransaction) => void;
  onShiftKeep: (rule: RecurringTransaction) => void;
  onEdit: (rule: RecurringTransaction) => void;
  onToggleActive: (rule: RecurringTransaction) => void;
  onDelete: (rule: RecurringTransaction) => void;
  onOpenTransaction: (transactionId: string) => void;
}

export function RecurringDetailSheet({
  visible,
  rule,
  seriesHistory,
  ruleTransactions,
  onClose,
  onApprove,
  onSkip,
  onShiftAlter,
  onShiftKeep,
  onEdit,
  onToggleActive,
  onDelete,
  onOpenTransaction,
}: RecurringDetailSheetProps) {
  const isDueApproval =
    rule !== null &&
    rule.active &&
    !rule.auto_submit &&
    isRecurringOccurrenceDueNow(rule.effective_next_date, rule.scheduled_time, rule.end_date);

  return (
    <KeyboardSheetModal visible={visible && rule !== null} onClose={onClose} maxHeightRatio={0.9}>
      {rule ? (
        <MagneticModalScrollView>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle} numberOfLines={1}>
              {rule.payee || rule.category_name || 'Recurring Schedule'}
            </Text>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnText}>Close</Text>
            </Pressable>
          </View>

          <View style={styles.summaryBox}>
            <Text style={styles.summaryAmount}>
              {rule.currency} {formatMoney(rule.amount)} ({rule.type.toUpperCase()})
            </Text>
            <Text style={styles.summaryLine}>
              Account: {rule.account_name}
              {rule.to_account_name ? ` → ${rule.to_account_name}` : ''}
            </Text>
            <Text style={styles.summaryLine}>
              Schedule: {formatRecurrenceSummary(rule)} (anchor {rule.anchor_date})
            </Text>
            <Text style={styles.summaryLine}>
              Next payment: {rule.effective_next_date}
              {rule.next_override_date
                ? ` (one-time shift from ${rule.next_due_date})`
                : ''}
            </Text>
            <Text style={styles.summaryLine}>
              Mode:{' '}
              {rule.auto_submit
                ? 'Auto-submitted when due'
                : rule.scheduled_time
                  ? `Requires approval at ${rule.scheduled_time.slice(0, 5)}`
                  : 'Requires approval (waits entire day)'}
            </Text>
            {rule.end_date ? (
              <Text style={styles.summaryLine}>End date: {rule.end_date}</Text>
            ) : null}
          </View>

          {isDueApproval ? (
            <View style={styles.dueActionsRow}>
              <Pressable style={styles.approveActionBtn} onPress={() => onApprove(rule)}>
                <Text style={styles.approveActionText}>✓ Approve Today</Text>
              </Pressable>
              <Pressable style={styles.skipActionBtn} onPress={() => onSkip(rule)}>
                <Text style={styles.skipActionText}>Skip Once</Text>
              </Pressable>
            </View>
          ) : null}

          {rule.active ? (
            <View style={styles.shiftGroup}>
              <Text style={styles.groupLabel}>Shift Schedule</Text>

              <Pressable style={styles.shiftAlterBtn} onPress={() => onShiftAlter(rule)}>
                <Text style={styles.shiftAlterTitle}>
                  Shift next payment to & alter schedule
                </Text>
                <Text style={styles.shiftAlterSub}>
                  Closes current schedule with end date and starts new schedule on chosen date
                </Text>
              </Pressable>

              <Pressable style={styles.shiftKeepBtn} onPress={() => onShiftKeep(rule)}>
                <Text style={styles.shiftKeepTitle}>Shift next payment & keep schedule</Text>
                <Text style={styles.shiftKeepSub}>
                  Moves only the upcoming payment; future payments stay on original cadence
                </Text>
              </Pressable>
            </View>
          ) : null}

          {seriesHistory.length > 1 ? (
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
          ) : null}

          <View style={styles.manageRow}>
            <Pressable style={styles.secondaryBtn} onPress={() => onEdit(rule)}>
              <Text style={styles.secondaryBtnText}>Edit Rule</Text>
            </Pressable>

            {!rule.end_date ? (
              <Pressable style={styles.secondaryBtn} onPress={() => onToggleActive(rule)}>
                <Text style={styles.secondaryBtnText}>
                  {rule.active ? 'Pause' : 'Resume'}
                </Text>
              </Pressable>
            ) : null}

            <Pressable style={styles.dangerBtn} onPress={() => onDelete(rule)}>
              <Text style={styles.dangerBtnText}>Delete</Text>
            </Pressable>
          </View>

          <View style={styles.ruleTxnsSection}>
            <Text style={styles.groupLabel}>
              Recorded Transactions ({ruleTransactions.length})
            </Text>
            {ruleTransactions.length === 0 ? (
              <Text style={styles.ruleTxnsEmpty}>
                No transactions recorded from this schedule yet.
              </Text>
            ) : (
              <View>
                {ruleTransactions.map((t) => (
                  <TransactionRow
                    key={t.id}
                    transaction={t}
                    compact
                    onPress={onOpenTransaction}
                  />
                ))}
              </View>
            )}
          </View>
        </MagneticModalScrollView>
      ) : null}
    </KeyboardSheetModal>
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
  summaryBox: {
    backgroundColor: '#F8F9FA',
    borderRadius: 14,
    padding: 14,
    gap: 5,
    marginBottom: 14,
  },
  summaryAmount: {
    fontSize: 18,
    fontWeight: '800',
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
    marginBottom: 16,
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
    backgroundColor: '#E9ECEF',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  skipActionText: {
    color: '#495057',
    fontWeight: '700',
    fontSize: 14,
  },
  shiftGroup: {
    gap: 8,
    marginBottom: 16,
  },
  groupLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: 4,
  },
  shiftAlterBtn: {
    backgroundColor: '#E7F1FF',
    borderWidth: 1,
    borderColor: '#90CAF9',
    borderRadius: 14,
    padding: 12,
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
    borderColor: '#DEE2E6',
    borderRadius: 14,
    padding: 12,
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
    marginBottom: 16,
    gap: 4,
  },
  seriesItem: {
    fontSize: 12,
    color: '#495057',
  },
  manageRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
  },
  secondaryBtn: {
    flex: 1,
    backgroundColor: '#E9ECEF',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: '#212529',
    fontWeight: '700',
    fontSize: 13,
  },
  dangerBtn: {
    flex: 1,
    backgroundColor: '#FFEBEE',
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  dangerBtnText: {
    color: '#D32F2F',
    fontWeight: '700',
    fontSize: 13,
  },
  ruleTxnsSection: {
    marginTop: 4,
    marginBottom: 12,
  },
  ruleTxnsEmpty: {
    fontSize: 13,
    color: '#868E96',
    fontStyle: 'italic',
    paddingVertical: 8,
  },
});
