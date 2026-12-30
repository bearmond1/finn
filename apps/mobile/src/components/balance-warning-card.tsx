import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Palette, Radii } from '@/constants/theme';
import type { AccountBalanceWarning } from '@/db/types';
import { formatMoney } from '@/utils/format';

interface BalanceWarningCardProps {
  warning: AccountBalanceWarning;
  showAccountName?: boolean;
  onAdjust: (accountId: string) => void;
  onDismiss: (accountId: string) => void;
}

export const BalanceWarningCard = React.memo(function BalanceWarningCard({
  warning,
  showAccountName = true,
  onAdjust,
  onDismiss,
}: BalanceWarningCardProps) {
  const diffSign = warning.diff > 0 ? '+' : '-';
  const hasPendingNote = Boolean(warning.pending_delta && Math.abs(warning.pending_delta) >= 0.01);

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Text style={styles.title} numberOfLines={1}>
          {showAccountName
            ? `⚠️ ${warning.account_icon} ${warning.account_name} balance differs`
            : '⚠️ Balance differs from SMS'}
        </Text>
        <Pressable style={styles.dismissBtn} onPress={() => onDismiss(warning.account_id)}>
          <Text style={styles.dismissText}>Dismiss</Text>
        </Pressable>
      </View>

      <Text style={styles.meta}>
        Finn: {formatMoney(warning.app_balance)} {warning.currency} • {warning.sender_address}:{' '}
        {formatMoney(warning.sms_balance)} {warning.currency}
      </Text>
      {hasPendingNote ? (
        <Text style={styles.pendingNote}>
          Accounting for {warning.pending_delta! > 0 ? '+' : ''}
          {formatMoney(warning.pending_delta!)} {warning.currency} in pending SMS
        </Text>
      ) : null}

      <Pressable
        style={({ pressed }) => [styles.adjustBtn, pressed && styles.pressed]}
        onPress={() => onAdjust(warning.account_id)}>
        <Text style={styles.adjustBtnText}>
          One-Tap Adjust ({diffSign}
          {formatMoney(Math.abs(warning.diff))} {warning.currency})
        </Text>
      </Pressable>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: Palette.warningSoft,
    borderWidth: 1,
    borderColor: Palette.warningBorder,
    borderRadius: Radii.card,
    padding: 14,
    marginBottom: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  title: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.warningText,
    flex: 1,
  },
  dismissBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  dismissText: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.textSubtle,
  },
  meta: {
    fontSize: 12,
    color: Palette.warningText,
    marginBottom: 4,
  },
  pendingNote: {
    fontSize: 11,
    color: Palette.warningMuted,
    marginBottom: 8,
  },
  adjustBtn: {
    marginTop: 6,
    backgroundColor: Palette.warning,
    paddingVertical: 10,
    borderRadius: Radii.md,
    alignItems: 'center',
  },
  adjustBtnText: {
    color: Palette.textInverse,
    fontSize: 13,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.78,
  },
});
