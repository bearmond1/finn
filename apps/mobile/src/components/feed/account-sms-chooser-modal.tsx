import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { KeyboardSheetModal } from '@/components/keyboard-sheet-modal';
import { MagneticModalScrollView } from '@/components/magnetic-modal-scroll-view';
import type { Account, AccountSmsBinding } from '@/db/types';

interface AccountSmsChooserModalProps {
  visible: boolean;
  accounts: Account[];
  bindingsByAccount: Record<string, AccountSmsBinding>;
  onSelect: (account: Account) => void;
  onClose: () => void;
}

export function AccountSmsChooserModal({
  visible,
  accounts,
  bindingsByAccount,
  onSelect,
  onClose,
}: AccountSmsChooserModalProps) {
  return (
    <KeyboardSheetModal visible={visible} onClose={onClose} maxHeightRatio={0.8}>
      <Text style={styles.title}>Pick Account to Bind SMS Thread</Text>

      <MagneticModalScrollView>
        {accounts.map((acc) => {
          const existingBind = bindingsByAccount[acc.id] || null;
          return (
            <Pressable
              key={acc.id}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              onPress={() => {
                onClose();
                onSelect(acc);
              }}>
              <View style={styles.left}>
                <Text style={styles.icon}>{acc.icon || '💳'}</Text>
                <View style={styles.info}>
                  <Text style={styles.name} numberOfLines={1}>
                    {acc.name} ({acc.currency})
                  </Text>
                  <Text style={styles.sub} numberOfLines={1}>
                    {existingBind
                      ? `Bound to "${existingBind.sender_address}"`
                      : 'No SMS thread bound'}
                  </Text>
                </View>
              </View>
              <Text style={styles.action}>{existingBind ? 'Change ›' : 'Bind ›'}</Text>
            </Pressable>
          );
        })}

        <Pressable style={styles.cancelBtn} onPress={onClose}>
          <Text style={styles.cancelText}>Cancel</Text>
        </Pressable>
      </MagneticModalScrollView>
    </KeyboardSheetModal>
  );
}

const styles = StyleSheet.create({
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 14,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#E9ECEF',
    borderRadius: 14,
    padding: 12,
    marginBottom: 8,
  },
  pressed: {
    opacity: 0.75,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 10,
  },
  icon: {
    fontSize: 22,
  },
  info: {
    flex: 1,
  },
  name: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
  },
  sub: {
    fontSize: 12,
    color: '#6C757D',
    marginTop: 2,
  },
  action: {
    fontSize: 13,
    fontWeight: '700',
    color: '#007AFF',
    marginLeft: 8,
  },
  cancelBtn: {
    marginTop: 6,
    backgroundColor: '#E9ECEF',
    paddingVertical: 13,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#495057',
  },
});
