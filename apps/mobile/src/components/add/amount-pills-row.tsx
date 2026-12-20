import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

import type { AmountPill } from '@/db/repo';
import { formatMoney } from '@/utils/format';

interface AmountPillsRowProps {
  pills: AmountPill[];
  currency: string;
  activeAmount: number | null;
  onPick: (pill: AmountPill) => void;
}

export function AmountPillsRow({
  pills,
  currency,
  activeAmount,
  onPick,
}: AmountPillsRowProps) {
  if (pills.length === 0) return null;

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.row}>
        {pills.map((pill, idx) => {
          const isActive =
            activeAmount !== null && Math.abs(activeAmount - pill.amount) < 0.005;
          const isRecurring = pill.source === 'recurring';
          const isLocation = pill.source === 'location';
          const amtText = formatMoney(pill.amount, Number.isInteger(pill.amount) ? 0 : 2);
          const display = isRecurring
            ? `${pill.label} • ${amtText}`
            : isLocation
              ? `📍 ${pill.stat === 'median' ? '~' : ''}${amtText}`
              : `${pill.stat === 'median' ? '~' : ''}${currency ? `${currency} ` : ''}${amtText}`;

          return (
            <TouchableOpacity
              key={`${pill.source}-${pill.stat}-${pill.amount}-${idx}`}
              activeOpacity={0.75}
              style={[
                styles.pill,
                isRecurring && styles.pillRecurring,
                isLocation && styles.pillLocation,
                isActive && styles.pillActive,
              ]}
              onPress={() => onPick(pill)}>
              <Text
                style={[
                  styles.pillText,
                  isRecurring && styles.pillTextRecurring,
                  isLocation && styles.pillTextLocation,
                  isActive && styles.pillTextActive,
                ]}
                numberOfLines={1}>
                {display}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: -6,
    marginBottom: 14,
  },
  row: {
    gap: 8,
    paddingVertical: 2,
  },
  pill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 16,
    paddingVertical: 7,
    paddingHorizontal: 12,
  },
  pillRecurring: {
    backgroundColor: '#EEF2FF',
    borderColor: '#C7D2FE',
  },
  pillLocation: {
    backgroundColor: '#E8F5E9',
    borderColor: '#A5D6A7',
  },
  pillActive: {
    backgroundColor: '#007AFF',
    borderColor: '#007AFF',
  },
  pillText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#343A40',
  },
  pillTextRecurring: {
    color: '#3730A3',
  },
  pillTextLocation: {
    color: '#1B5E20',
  },
  pillTextActive: {
    color: '#FFFFFF',
  },
});
