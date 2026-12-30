import React, { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect } from 'expo-router';

import { AccountFormModal } from '@/components/accounts/account-form-modal';
import { SmsThreadPickerModal } from '@/components/sms-thread-picker-modal';
import { Palette, Radii, Shadows } from '@/constants/theme';
import { listAccounts, listSmsBindings } from '@/db/repo';
import type { Account, AccountSmsBinding } from '@/db/types';
import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';
import { useLocationSnapshot } from '@/services/location';
import { formatMoney } from '@/utils/format';
import { subscribeDataChanged } from '@/utils/toast';

export default function AccountsScreen() {
  const loc = useLocationSnapshot();
  const magnetic = useMagneticScroll(Platform.OS === 'web' ? 76 : 0);

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [bindingsByAccount, setBindingsByAccount] = useState<Record<string, AccountSmsBinding>>({});
  const [smsTargetAccount, setSmsTargetAccount] = useState<Account | null>(null);
  const [createVisible, setCreateVisible] = useState(false);

  const loadAccounts = useCallback(() => {
    try {
      setAccounts(listAccounts(true));
      const map: Record<string, AccountSmsBinding> = {};
      for (const b of listSmsBindings()) {
        map[b.account_id] = b;
      }
      setBindingsByAccount(map);
    } catch (e) {
      console.error('Error loading accounts:', e);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadAccounts();
      return subscribeDataChanged(loadAccounts);
    }, [loadAccounts])
  );

  const existingCurrencies = useMemo(() => accounts.map((a) => a.currency), [accounts]);

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>Accounts</Text>
          <Pressable style={styles.addBtn} onPress={() => setCreateVisible(true)}>
            <Text style={styles.addBtnText}>+ Add Account</Text>
          </Pressable>
        </View>

        <FlatList
          ref={magnetic.scrollRef}
          {...magnetic.scrollProps}
          data={accounts}
          keyExtractor={(item) => item.id}
          contentContainerStyle={[
            styles.listContent,
            { paddingBottom: magnetic.spacerHeight },
          ]}
          renderItem={({ item }) => {
            const boundSms = bindingsByAccount[item.id];
            return (
              <Pressable
                style={({ pressed }) => [
                  styles.accountCard,
                  item.archived && styles.accountCardArchived,
                  pressed && styles.pressed,
                ]}
                onPress={() =>
                  router.push({ pathname: '/account/[id]', params: { id: item.id } })
                }>
                <View style={styles.cardLeft}>
                  <View style={styles.accountIconBox}>
                    <Text style={styles.accountIcon}>{item.icon || '💳'}</Text>
                  </View>
                  <View style={styles.cardInfo}>
                    <View style={styles.nameRow}>
                      <Text style={styles.accountName} numberOfLines={1}>
                        {item.name}
                      </Text>
                      {item.archived ? (
                        <View style={styles.archivedBadge}>
                          <Text style={styles.archivedBadgeText}>Archived</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.accountType}>
                      {item.type.toUpperCase()} • {item.currency}
                    </Text>
                    {!item.archived ? (
                      <TouchableOpacity
                        style={[styles.smsChip, boundSms && styles.smsChipBound]}
                        onPress={(e) => {
                          e.stopPropagation();
                          setSmsTargetAccount(item);
                        }}>
                        <Text style={[styles.smsChipText, boundSms && styles.smsChipTextBound]}>
                          {boundSms ? `💬 ${boundSms.sender_address}` : '💬 Bind SMS thread'}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                    {item.note ? (
                      <Text style={styles.accountNote} numberOfLines={1}>
                        {item.note}
                      </Text>
                    ) : null}
                  </View>
                </View>

                <View style={styles.cardRightWrap}>
                  <Text style={styles.balanceText}>
                    {item.currency} {formatMoney(item.balance || 0)}
                  </Text>
                  <Text style={styles.chevron}>›</Text>
                </View>
              </Pressable>
            );
          }}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyIcon}>🏦</Text>
              <Text style={styles.emptyTitle}>No accounts yet</Text>
              <Text style={styles.emptySub}>
                Create a checking, card, or cash account to start tracking balances and
                transactions.
              </Text>
              <Pressable
                style={({ pressed }) => [styles.emptyCtaBtn, pressed && styles.pressed]}
                onPress={() => setCreateVisible(true)}>
                <Text style={styles.emptyCtaText}>+ Create First Account</Text>
              </Pressable>
            </View>
          }
        />

        <AccountFormModal
          visible={createVisible}
          existingCurrencies={existingCurrencies}
          isoCountryCode={loc.isoCountryCode}
          onSaved={loadAccounts}
          onClose={() => setCreateVisible(false)}
        />

        <SmsThreadPickerModal
          visible={smsTargetAccount !== null}
          account={smsTargetAccount}
          currentBinding={smsTargetAccount ? bindingsByAccount[smsTargetAccount.id] || null : null}
          onBound={loadAccounts}
          onClose={() => setSmsTargetAccount(null)}
        />
      </View>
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
    paddingTop: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    color: '#212529',
  },
  addBtn: {
    backgroundColor: '#007AFF',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 18,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 14,
  },
  listContent: {
    gap: 12,
  },
  accountCard: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  accountCardArchived: {
    opacity: 0.65,
  },
  pressed: {
    opacity: 0.75,
  },
  cardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 10,
  },
  accountIconBox: {
    width: 46,
    height: 46,
    borderRadius: 14,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  accountIcon: {
    fontSize: 22,
  },
  cardInfo: {
    flex: 1,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  accountName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#212529',
    flexShrink: 1,
  },
  archivedBadge: {
    backgroundColor: '#E9ECEF',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  archivedBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#6C757D',
  },
  accountType: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  smsChip: {
    alignSelf: 'flex-start',
    marginTop: 6,
    backgroundColor: '#F1F3F5',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  smsChipBound: {
    backgroundColor: '#E7F5FF',
  },
  smsChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#495057',
  },
  smsChipTextBound: {
    color: '#007AFF',
  },
  accountNote: {
    fontSize: 12,
    color: '#868E96',
    marginTop: 4,
  },
  cardRightWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  balanceText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  chevron: {
    fontSize: 20,
    color: Palette.textPlaceholder,
  },
  emptyBox: {
    alignItems: 'center',
    backgroundColor: Palette.surface,
    borderRadius: Radii.cardLg,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    paddingVertical: 40,
    paddingHorizontal: 24,
    marginTop: 12,
    ...Shadows.card,
  },
  emptyIcon: {
    fontSize: 40,
    marginBottom: 10,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: Palette.text,
    marginBottom: 6,
  },
  emptySub: {
    fontSize: 13,
    color: Palette.textMuted,
    textAlign: 'center',
    lineHeight: 19,
    marginBottom: 16,
  },
  emptyCtaBtn: {
    backgroundColor: Palette.primary,
    paddingVertical: 11,
    paddingHorizontal: 18,
    borderRadius: Radii.chip,
  },
  emptyCtaText: {
    color: Palette.textInverse,
    fontSize: 14,
    fontWeight: '700',
  },
});
