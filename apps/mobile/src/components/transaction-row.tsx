import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Palette, Radii, Shadows } from '@/constants/theme';
import type { Transaction } from '@/db/types';
import { isCrossCurrency } from '@/services/fx-math';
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
  const isForeign =
    transaction.type !== 'transfer' &&
    isCrossCurrency(transaction.currency, transaction.account_currency);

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

      <View style={styles.amountCol}>
        <Text
          style={[compact ? styles.compactAmount : styles.amount, { color: appearance.amountColor }]}>
          {appearance.sign}
          {formatMoney(transaction.amount)} {transaction.currency}
        </Text>
        {isForeign && transaction.account_currency ? (
          <Text style={styles.convertedSub}>
            ≈ {formatMoney(transaction.converted_amount)} {transaction.account_currency}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Palette.surface,
    padding: 14,
    borderRadius: Radii.card,
    marginBottom: 10,
    ...Shadows.card,
  },
  compactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Palette.canvas,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: Radii.input,
    marginBottom: 6,
  },
  pressed: {
    opacity: 0.72,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: Radii.chip,
    backgroundColor: Palette.canvas,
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
    color: Palette.text,
  },
  compactTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: Palette.text,
  },
  subtitle: {
    fontSize: 12,
    color: Palette.textSubtle,
    marginTop: 2,
  },
  amountCol: {
    alignItems: 'flex-end',
  },
  amount: {
    fontSize: 15,
    fontWeight: '700',
  },
  compactAmount: {
    fontSize: 14,
    fontWeight: '700',
  },
  convertedSub: {
    fontSize: 11,
    fontWeight: '600',
    color: Palette.textMuted,
    marginTop: 2,
  },
});
