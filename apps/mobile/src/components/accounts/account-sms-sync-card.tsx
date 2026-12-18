import React from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { BalanceWarningCard } from '@/components/balance-warning-card';
import type { Account, AccountBalanceWarning, AccountSmsBinding } from '@/db/types';
import { formatMoney } from '@/utils/format';

interface AccountSmsSyncCardProps {
  account: Account;
  smsBinding: AccountSmsBinding | null;
  balanceWarning: AccountBalanceWarning | null;
  onOpenPicker: () => void;
  onRescan: () => void;
  onUnbind: () => void;
  onAdjustBalance: () => void;
  onDismissWarning: () => void;
}

export const AccountSmsSyncCard = React.memo(function AccountSmsSyncCard({
  account,
  smsBinding,
  balanceWarning,
  onOpenPicker,
  onRescan,
  onUnbind,
  onAdjustBalance,
  onDismissWarning,
}: AccountSmsSyncCardProps) {
  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.titleCol}>
          <Text style={styles.title}>SMS Transaction Sync</Text>
          <Text style={styles.sub}>
            {smsBinding
              ? `Bound to "${smsBinding.sender_address}"`
              : 'Bind a bank SMS thread to suggest transactions for this account'}
          </Text>
        </View>
        <Pressable style={styles.bindBtn} onPress={onOpenPicker}>
          <Text style={styles.bindBtnText}>
            {smsBinding ? 'Change Thread' : '💬 Bind SMS'}
          </Text>
        </Pressable>
      </View>

      {smsBinding ? (
        <View style={styles.metaRow}>
          <Text style={styles.metaText}>
            {smsBinding.last_sms_balance != null
              ? `Latest SMS Balance: ${smsBinding.last_sms_balance_currency || account.currency} ${formatMoney(Number(smsBinding.last_sms_balance))}`
              : 'No balance line seen in recent SMS'}
          </Text>
          <View style={styles.inlineActions}>
            <Pressable onPress={onRescan}>
              <Text style={styles.linkAction}>Scan</Text>
            </Pressable>
            <Pressable
              onPress={() =>
                Alert.alert(
                  'Unbind SMS Thread',
                  `Stop reading "${smsBinding.sender_address}" into "${account.name}"?`,
                  [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Unbind', style: 'destructive', onPress: onUnbind },
                  ]
                )
              }>
              <Text style={styles.unbindAction}>Unbind</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {balanceWarning ? (
        <View style={styles.warningWrap}>
          <BalanceWarningCard
            warning={balanceWarning}
            showAccountName={false}
            onAdjust={onAdjustBalance}
            onDismiss={onDismissWarning}
          />
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleCol: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  sub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  bindBtn: {
    backgroundColor: '#E7F1FF',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  bindBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F3F5',
    gap: 8,
  },
  metaText: {
    fontSize: 12,
    color: '#495057',
    flex: 1,
  },
  inlineActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  linkAction: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  unbindAction: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D32F2F',
  },
  warningWrap: {
    marginTop: 12,
  },
});
