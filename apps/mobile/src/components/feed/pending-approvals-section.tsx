import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { RecurringTransaction } from '@/db/types';
import { formatMoney } from '@/utils/format';
import { getTransactionAppearance } from '@/utils/transaction-display';

interface PendingApprovalsSectionProps {
  items: RecurringTransaction[];
  todayStr: string;
  onManageAll: () => void;
  onApprove: (rule: RecurringTransaction) => void;
  onShift: (rule: RecurringTransaction) => void;
  onSkip: (rule: RecurringTransaction) => void;
}

export const PendingApprovalsSection = React.memo(function PendingApprovalsSection({
  items,
  todayStr,
  onManageAll,
  onApprove,
  onShift,
  onSkip,
}: PendingApprovalsSectionProps) {
  if (items.length === 0) return null;

  return (
    <View style={styles.section}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle}>Waiting for Approval ({items.length})</Text>
        <Pressable onPress={onManageAll}>
          <Text style={styles.manageLink}>All Recurring ›</Text>
        </Pressable>
      </View>

      <View style={styles.list}>
        {items.map((item) => {
          const isTransfer = item.type === 'transfer';
          const appearance = getTransactionAppearance(item.type, {
            categoryIcon: item.category_icon || '↻',
          });
          const sign = isTransfer ? '⇄' : appearance.sign;
          const timeBadge = item.scheduled_time
            ? `⏰ ${item.scheduled_time.slice(0, 5)}`
            : 'All day';
          const dateLabel =
            item.effective_next_date === todayStr
              ? timeBadge
              : `${item.effective_next_date} • ${timeBadge}`;

          return (
            <View key={item.id} style={styles.card}>
              <View style={styles.topRow}>
                <View style={styles.left}>
                  <View style={styles.iconBox}>
                    <Text style={styles.icon}>{isTransfer ? '⇄' : item.category_icon || '↻'}</Text>
                  </View>
                  <View style={styles.details}>
                    <Text style={styles.title} numberOfLines={1}>
                      {item.payee ||
                        (isTransfer && item.to_account_name
                          ? `Transfer to ${item.to_account_name}`
                          : item.category_name || 'Recurring Payment')}
                    </Text>
                    <Text style={styles.meta} numberOfLines={1}>
                      {item.account_name} • {dateLabel}
                    </Text>
                  </View>
                </View>

                <Text style={[styles.amount, { color: appearance.amountColor }]}>
                  {sign} {item.currency} {formatMoney(item.amount)}
                </Text>
              </View>

              <View style={styles.actions}>
                <Pressable style={styles.approveBtn} onPress={() => onApprove(item)}>
                  <Text style={styles.approveBtnText}>✓ Approve</Text>
                </Pressable>
                <Pressable style={styles.shiftBtn} onPress={() => onShift(item)}>
                  <Text style={styles.shiftBtnText}>Shift Date</Text>
                </Pressable>
                <Pressable style={styles.skipBtn} onPress={() => onSkip(item)}>
                  <Text style={styles.skipBtnText}>Skip</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  section: {
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#B26A00',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  manageLink: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
  },
  list: {
    gap: 10,
  },
  card: {
    backgroundColor: '#FFFDF5',
    borderWidth: 1,
    borderColor: '#FFE082',
    borderRadius: 16,
    padding: 13,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 10,
  },
  iconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#FFF3CD',
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    fontSize: 18,
  },
  details: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  meta: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  amount: {
    fontSize: 15,
    fontWeight: '700',
  },
  actions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 10,
  },
  approveBtn: {
    flex: 1.4,
    backgroundColor: '#2E7D32',
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
  },
  approveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  shiftBtn: {
    flex: 1,
    backgroundColor: '#E7F1FF',
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
  },
  shiftBtnText: {
    color: '#007AFF',
    fontWeight: '700',
    fontSize: 13,
  },
  skipBtn: {
    flex: 0.75,
    backgroundColor: '#E9ECEF',
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
  },
  skipBtnText: {
    color: '#495057',
    fontWeight: '600',
    fontSize: 13,
  },
});
