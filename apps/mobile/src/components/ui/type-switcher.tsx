import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Palette, Radii, Shadows } from '@/constants/theme';
import type { TransactionType } from '@/db/types';

interface TypeSwitcherProps {
  value: TransactionType;
  onChange: (type: TransactionType) => void;
}

const TYPES: TransactionType[] = ['expense', 'income', 'transfer'];

export function TypeSwitcher({ value, onChange }: TypeSwitcherProps) {
  return (
    <View style={styles.container}>
      {TYPES.map((t) => {
        const active = value === t;
        return (
          <Pressable
            key={t}
            style={[styles.btn, active && styles.btnActive]}
            onPress={() => onChange(t)}>
            <Text style={[styles.text, active && styles.textActive]}>{t.toUpperCase()}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    backgroundColor: Palette.surfaceTrack,
    borderRadius: Radii.chip,
    padding: 4,
    marginBottom: 14,
  },
  btn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: Radii.md,
  },
  btnActive: {
    backgroundColor: Palette.surface,
    ...Shadows.segment,
  },
  text: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.textMuted,
  },
  textActive: {
    color: Palette.text,
  },
});
