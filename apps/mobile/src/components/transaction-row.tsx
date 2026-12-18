import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { Transaction } from '@/db/types';
import { formatMoney } from '@/utils/format';
import { getTransactionAppearance, getTransactionTitle } from '@/utils/transaction-display';

interface TransactionRowProps {
  transaction: Transaction;
  perspectiveAccountId?: string | null;
  compact?: boolean;
  onPress: (transactionId: string) => void;
}

export const TransactionRow = React.memo(function TransactionRow({
  transaction,
  perspectiveAccountId,
  compact = false,
  onPress,
}: TransactionRowProps) {
  const isTransferIn =
    Boolean(perspectiveAccountId) &&
    transaction.type === 'transfer' &&
    transaction.to_account_id === perspectiveAccountId;

  const appearance = getTransactionAppearance(transaction.type, {
    isTransferIn,
    categoryIcon: transaction.category_icon,
  });
  const title = getTransactionTitle(transaction, perspectiveAccountId);
  const timeText = transaction.time ? ` • ${transaction.time.slice(0, 5)}` : '';
  const showAccountName = !perspectiveAccountId && Boolean(transaction.account_name);

  return (
    <Pressable
      style={({ pressed }) => [
        compact ? styles.compactRow : styles.card,
        pressed && styles.pressed,
      ]}
      onPress={() => onPress(transaction.id)}>
      {!compact ? (
        <View style={styles.iconWrap}>
          <Text style={styles.iconText}>{appearance.icon}</Text>
        </View>
      ) : null}

      <View style={styles.body}>
        <Text style={compact ? styles.compactTitle : styles.title} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.subtitle} numberOfLines={1}>
          {showAccountName ? `${transaction.account_name} • ` : ''}
          {transaction.date}
          {timeText}
          {transaction.location_name ? ` • 📍 ${transaction.location_name}` : ''}
        </Text>
      </View>

      <Text style={[compact ? styles.compactAmount : styles.amount, { color: appearance.amountColor }]}>
        {appearance.sign}
        {formatMoney(transaction.amount)} {transaction.currency}
      </Text>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 14,
    borderRadius: 16,
    marginBottom: 10,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8F9FA',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    marginBottom: 6,
  },
  pressed: {
    opacity: 0.72,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#F8F9FA',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  iconText: {
    fontSize: 20,
  },
  body: {
    flex: 1,
    marginRight: 10,
  },
  title: {
    fontSize: 15,
    fontWeight: '600',
    color: '#212529',
  },
  compactTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
  },
  subtitle: {
    fontSize: 12,
    color: '#868E96',
    marginTop: 2,
  },
  amount: {
    fontSize: 15,
    fontWeight: '700',
  },
  compactAmount: {
    fontSize: 14,
    fontWeight: '700',
  },
});
