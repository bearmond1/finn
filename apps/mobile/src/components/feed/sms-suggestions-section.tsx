import React from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import type { SmsSuggestion } from '@/db/types';
import { formatMoney } from '@/utils/format';

interface SmsSuggestionsSectionProps {
  suggestions: SmsSuggestion[];
  showAll: boolean;
  smsBindingsCount: number;
  hasAccounts: boolean;
  onToggleShowAll: () => void;
  onRescan: () => void;
  onDismissAll: () => void;
  onPickCategory: (suggestion: SmsSuggestion) => void;
  onOpenLocation: (lat: number, lon: number) => void;
  onLinkDuplicate: (suggestion: SmsSuggestion) => void;
  onAccept: (suggestion: SmsSuggestion) => void;
  onDismiss: (suggestion: SmsSuggestion) => void;
  onOpenBindFlow: () => void;
}

export const SmsSuggestionsSection = React.memo(function SmsSuggestionsSection({
  suggestions,
  showAll,
  smsBindingsCount,
  hasAccounts,
  onToggleShowAll,
  onRescan,
  onDismissAll,
  onPickCategory,
  onOpenLocation,
  onLinkDuplicate,
  onAccept,
  onDismiss,
  onOpenBindFlow,
}: SmsSuggestionsSectionProps) {
  if (suggestions.length === 0) {
    if (Platform.OS !== 'android' || smsBindingsCount > 0 || !hasAccounts) {
      return null;
    }
    return (
      <Pressable
        style={({ pressed }) => [styles.setupBanner, pressed && styles.pressed]}
        onPress={onOpenBindFlow}>
        <View style={styles.setupLeft}>
          <Text style={styles.setupTitle}>💬 Suggested Transactions from SMS</Text>
          <Text style={styles.setupSub}>
            Pick an account and bind its bank SMS thread (TBC, Credo) to pull transactions
            automatically.
          </Text>
        </View>
        <Text style={styles.setupArrow}>Bind ›</Text>
      </Pressable>
    );
  }

  const visibleSuggestions = showAll ? suggestions : suggestions.slice(0, 3);

  return (
    <View style={styles.section}>
      <View style={styles.headerRow}>
        <Text style={styles.sectionTitle}>💬 Suggested from SMS ({suggestions.length})</Text>
        <View style={styles.headerActions}>
          <Pressable hitSlop={8} onPress={onRescan}>
            <Text style={styles.actionLink}>↻ Scan</Text>
          </Pressable>
          <Pressable
            hitSlop={8}
            onPress={() =>
              Alert.alert(
                'Dismiss All Suggestions',
                `Dismiss ${suggestions.length} suggested SMS transaction(s)?`,
                [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Dismiss All', style: 'destructive', onPress: onDismissAll },
                ]
              )
            }>
            <Text style={styles.dismissAllLink}>Dismiss all</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.list}>
        {visibleSuggestions.map((s) => {
          const isIncome = s.type === 'income';
          const sign = isIncome ? '+' : '-';
          const amountColor = isIncome ? '#2E7D32' : '#D32F2F';

          return (
            <View key={s.id} style={styles.card}>
              <View style={styles.cardTop}>
                <View style={styles.cardLeft}>
                  <Pressable style={styles.catIconBox} onPress={() => onPickCategory(s)}>
                    <Text style={styles.icon}>{s.category_icon || '📦'}</Text>
                  </Pressable>
                  <View style={styles.details}>
                    <Text style={styles.title} numberOfLines={1}>
                      {s.merchant ||
                        (isIncome ? 'Incoming Bank Transfer' : 'Bank Transfer / Debit')}
                    </Text>
                    <Text style={styles.meta} numberOfLines={1}>
                      {s.account_name} • {s.date} {s.time.slice(0, 5)}
                    </Text>
                    {s.note ? (
                      <Text style={styles.fxNote} numberOfLines={1}>
                        {s.note}
                      </Text>
                    ) : null}
                    {s.latitude != null && s.longitude != null ? (
                      <Pressable
                        onPress={() => onOpenLocation(Number(s.latitude), Number(s.longitude))}>
                        <Text style={styles.locationLink} numberOfLines={1}>
                          📍{' '}
                          {s.location_name ||
                            `${Number(s.latitude).toFixed(4)}, ${Number(s.longitude).toFixed(4)}`}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>

                <Text style={[styles.amount, { color: amountColor }]}>
                  {sign} {s.currency} {formatMoney(s.amount)}
                </Text>
              </View>

              {s.duplicate_of_txn_id ? (
                <View style={styles.dupWarnBanner}>
                  <Text style={styles.dupWarnText} numberOfLines={2}>
                    ⚠️ Possible duplicate of existing {s.currency}{' '}
                    {formatMoney(Number(s.duplicate_txn_amount || s.amount))} entry
                    {s.duplicate_txn_date ? ` (${s.duplicate_txn_date}` : ''}
                    {s.duplicate_txn_time ? ` ${s.duplicate_txn_time.slice(0, 5)}` : ''}
                    {s.duplicate_txn_date ? ')' : ''}
                    {s.duplicate_txn_payee ? ` • ${s.duplicate_txn_payee}` : ''}
                  </Text>
                  <Pressable style={styles.dupLinkBtn} onPress={() => onLinkDuplicate(s)}>
                    <Text style={styles.dupLinkBtnText}>Link & Skip</Text>
                  </Pressable>
                </View>
              ) : null}

              <View style={styles.cardActions}>
                <Pressable style={styles.catChip} onPress={() => onPickCategory(s)}>
                  <Text style={styles.catChipText} numberOfLines={1}>
                    {s.category_icon || '📦'} {s.category_name || 'Category'} ▾
                  </Text>
                </Pressable>

                <Pressable style={styles.addBtn} onPress={() => onAccept(s)}>
                  <Text style={styles.addBtnText}>
                    {s.duplicate_of_txn_id ? 'Add Anyway' : '✓ Add'}
                  </Text>
                </Pressable>

                <Pressable
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss SMS suggestion"
                  style={styles.dismissBtn}
                  onPress={() => onDismiss(s)}>
                  <Text style={styles.dismissBtnText}>✕</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>

      {suggestions.length > 3 ? (
        <Pressable style={styles.showMoreBtn} onPress={onToggleShowAll}>
          <Text style={styles.showMoreText}>
            {showAll
              ? 'Show fewer'
              : `Show all ${suggestions.length} suggested transactions`}
          </Text>
        </Pressable>
      ) : null}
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
    color: '#0056B3',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  actionLink: {
    fontSize: 12,
    fontWeight: '700',
    color: '#007AFF',
  },
  dismissAllLink: {
    fontSize: 12,
    fontWeight: '600',
    color: '#868E96',
  },
  list: {
    gap: 10,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D0EBFF',
    borderRadius: 16,
    padding: 13,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardLeft: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    flex: 1,
    gap: 10,
  },
  catIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#E7F5FF',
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
  fxNote: {
    fontSize: 11,
    color: '#495057',
    marginTop: 2,
  },
  locationLink: {
    fontSize: 11,
    fontWeight: '600',
    color: '#007AFF',
    marginTop: 3,
  },
  amount: {
    fontSize: 15,
    fontWeight: '700',
  },
  dupWarnBanner: {
    marginTop: 10,
    backgroundColor: '#FFF9DB',
    borderWidth: 1,
    borderColor: '#FFE066',
    borderRadius: 10,
    padding: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  dupWarnText: {
    flex: 1,
    fontSize: 11,
    color: '#664D03',
    lineHeight: 15,
  },
  dupLinkBtn: {
    backgroundColor: '#E67700',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
  },
  dupLinkBtnText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 10,
  },
  catChip: {
    flex: 1.4,
    backgroundColor: '#F1F3F5',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
  },
  catChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#212529',
  },
  addBtn: {
    flex: 1,
    backgroundColor: '#007AFF',
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  addBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 13,
  },
  dismissBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#868E96',
  },
  showMoreBtn: {
    marginTop: 8,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#E7F1FF',
    alignItems: 'center',
  },
  showMoreText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#007AFF',
  },
  setupBanner: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#D0EBFF',
    borderRadius: 16,
    padding: 14,
    marginBottom: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  setupLeft: {
    flex: 1,
  },
  setupTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#212529',
  },
  setupSub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 3,
    lineHeight: 17,
  },
  setupArrow: {
    fontSize: 14,
    fontWeight: '700',
    color: '#007AFF',
  },
  pressed: {
    opacity: 0.78,
  },
});
