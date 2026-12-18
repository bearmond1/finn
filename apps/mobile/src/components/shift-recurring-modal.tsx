import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { RecurringTransaction } from '@/db/types';
import { KeyboardSheetModal } from './keyboard-sheet-modal';

interface ShiftRecurringModalProps {
  rule: RecurringTransaction | null;
  onClose: () => void;
  onChooseMode: (mode: 'keep' | 'alter') => void;
}

export function ShiftRecurringModal({
  rule,
  onClose,
  onChooseMode,
}: ShiftRecurringModalProps) {
  return (
    <KeyboardSheetModal visible={rule !== null} onClose={onClose} maxHeightRatio={0.55}>
      <View style={styles.header}>
        <Text style={styles.title}>Shift Next Payment</Text>
        <Pressable onPress={onClose} style={styles.closeBtn}>
          <Text style={styles.closeText}>Cancel</Text>
        </Pressable>
      </View>

      {rule ? (
        <Text style={styles.subtitle}>
          {rule.payee || rule.category_name || 'Recurring payment'} • Currently due{' '}
          {rule.effective_next_date}
        </Text>
      ) : null}

      <Pressable
        style={({ pressed }) => [styles.optionCard, pressed && styles.pressed]}
        onPress={() => onChooseMode('keep')}>
        <Text style={styles.optionTitle}>Shift Next & Keep Schedule</Text>
        <Text style={styles.optionSub}>
          Moves only the next occurrence to a new date. Future occurrences stay on the original
          cadence.
        </Text>
      </Pressable>

      <Pressable
        style={({ pressed }) => [styles.optionCard, pressed && styles.pressed]}
        onPress={() => onChooseMode('alter')}>
        <Text style={styles.optionTitle}>Shift Next & Alter Schedule</Text>
        <Text style={styles.optionSub}>
          Ends the previous schedule and anchors all future payments starting from the new date.
        </Text>
      </Pressable>
    </KeyboardSheetModal>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  title: {
    fontSize: 19,
    fontWeight: '700',
    color: '#212529',
  },
  closeBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  closeText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#6C757D',
  },
  subtitle: {
    fontSize: 13,
    color: '#6C757D',
    marginBottom: 14,
  },
  optionCard: {
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  optionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#212529',
    marginBottom: 4,
  },
  optionSub: {
    fontSize: 12,
    color: '#6C757D',
    lineHeight: 17,
  },
  pressed: {
    opacity: 0.75,
  },
});
