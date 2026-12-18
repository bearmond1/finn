import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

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
    backgroundColor: '#E9ECEF',
    borderRadius: 14,
    padding: 4,
    marginBottom: 14,
  },
  btn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
  },
  btnActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 2,
  },
  text: {
    fontSize: 12,
    fontWeight: '700',
    color: '#6C757D',
  },
  textActive: {
    color: '#212529',
  },
});
