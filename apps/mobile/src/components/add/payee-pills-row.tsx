import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { InteractionTokens, Palette, Radii } from '@/constants/theme';
import type { PayeeSuggestion } from '@/db/repo';

interface PayeePillsRowProps {
  suggestions: PayeeSuggestion[];
  onPick: (suggestion: PayeeSuggestion) => void;
}

export function PayeePillsRow({ suggestions, onPick }: PayeePillsRowProps) {
  if (suggestions.length === 0) return null;

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.row}>
        {suggestions.map((s) => (
          <Pressable
            key={s.payee}
            hitSlop={6}
            style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
            onPress={() => onPick(s)}>
            {s.categoryIcon ? <Text style={styles.icon}>{s.categoryIcon}</Text> : null}
            <Text style={styles.text} numberOfLines={1}>
              {s.payee}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 8,
  },
  row: {
    gap: 8,
    paddingVertical: 2,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Palette.surface,
    borderWidth: 1,
    borderColor: Palette.border,
    borderRadius: Radii.chip,
    paddingVertical: 7,
    paddingHorizontal: 11,
  },
  pressed: {
    opacity: InteractionTokens.pressedOpacity,
    backgroundColor: Palette.primarySoft,
    borderColor: Palette.primary,
  },
  icon: {
    fontSize: 13,
  },
  text: {
    fontSize: 12,
    fontWeight: '600',
    color: Palette.textSecondary,
    maxWidth: 160,
  },
});
