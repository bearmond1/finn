import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { formatRecurrenceSummary, isRecurringOccurrenceDueNow } from '@/db/recurring-schedule';
import type { RecurringTransaction } from '@/db/types';
import { formatMoney } from '@/utils/format';
import { getTransactionAppearance } from '@/utils/transaction-display';

interface RecurringRuleCardProps {
  rule: RecurringTransaction;
  inactive?: boolean;
  onPress: (rule: RecurringTransaction) => void;
}

export const RecurringRuleCard = React.memo(function RecurringRuleCard({
  rule,
  inactive = false,
  onPress,
}: RecurringRuleCardProps) {
  if (inactive) {
    return (
      <Pressable
        style={({ pressed }) => [styles.ruleCard, styles.ruleCardInactive, pressed && styles.pressed]}
        onPress={() => onPress(rule)}>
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
      </Pressable>
    );
  }

  const isTransfer = rule.type === 'transfer';
  const appearance = getTransactionAppearance(rule.type, {
    categoryIcon: rule.category_icon || '↻',
  });
  const sign = isTransfer ? '⇄' : appearance.sign;
  const waitingNow =
    !rule.auto_submit &&
    isRecurringOccurrenceDueNow(rule.effective_next_date, rule.scheduled_time, rule.end_date);

  return (
    <Pressable
      style={({ pressed }) => [
        styles.ruleCard,
        waitingNow && styles.ruleCardDue,
        pressed && styles.pressed,
      ]}
      onPress={() => onPress(rule)}>
      <View style={styles.ruleTop}>
        <View style={styles.ruleLeft}>
          <View style={styles.iconBox}>
            <Text style={styles.iconText}>{isTransfer ? '⇄' : rule.category_icon || '↻'}</Text>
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
          <Text style={[styles.ruleAmount, { color: appearance.amountColor }]}>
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
                rule.auto_submit ? styles.modeBadgeTextAuto : styles.modeBadgeTextApproval,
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
    </Pressable>
  );
});

const styles = StyleSheet.create({
  ruleCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  ruleCardDue: {
    borderColor: '#FFB300',
    backgroundColor: '#FFFDF5',
  },
  ruleCardInactive: {
    opacity: 0.72,
    marginTop: 8,
  },
  pressed: {
    opacity: 0.75,
  },
  ruleTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  ruleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 10,
  },
  iconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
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
    backgroundColor: '#FFF3CD',
  },
  modeBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
  modeBadgeTextAuto: {
    color: '#2E7D32',
  },
  modeBadgeTextApproval: {
    color: '#996300',
  },
  ruleFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F3F5',
  },
  nextDateText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#495057',
    flex: 1,
  },
  nextDateTextDue: {
    color: '#B26A00',
  },
  manageHint: {
    fontSize: 12,
    fontWeight: '600',
    color: '#007AFF',
  },
  chevron: {
    fontSize: 20,
    color: '#ADB5BD',
  },
});
