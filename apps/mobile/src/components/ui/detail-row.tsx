import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

interface DetailRowProps {
  label: string;
  value: string;
  placeholder?: boolean;
  mono?: boolean;
  link?: boolean;
  last?: boolean;
  onPress?: () => void;
}

export function DetailRow({
  label,
  value,
  placeholder = false,
  mono = false,
  link = false,
  last = false,
  onPress,
}: DetailRowProps) {
  const valueStyle = link
    ? styles.linkValue
    : placeholder
      ? styles.placeholderValue
      : mono
        ? styles.monoValue
        : styles.editableValue;

  if (!onPress) {
    return (
      <View style={[styles.row, last && styles.lastRow]}>
        <Text style={styles.label}>{label}</Text>
        <Text style={valueStyle}>{value}</Text>
      </View>
    );
  }

  return (
    <Pressable
      style={({ pressed }) => [styles.row, last && styles.lastRow, pressed && styles.pressed]}
      onPress={onPress}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.valueWrap}>
        <Text style={valueStyle}>{value}</Text>
        {!link ? <Text style={styles.chevron}>›</Text> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F3F5',
    gap: 12,
  },
  lastRow: {
    borderBottomWidth: 0,
  },
  pressed: {
    opacity: 0.7,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#6C757D',
  },
  valueWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    justifyContent: 'flex-end',
  },
  editableValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#212529',
    textAlign: 'right',
    flexShrink: 1,
  },
  placeholderValue: {
    fontSize: 14,
    color: '#ADB5BD',
    textAlign: 'right',
    flexShrink: 1,
  },
  linkValue: {
    fontSize: 13,
    fontWeight: '600',
    color: '#007AFF',
    textAlign: 'right',
    flexShrink: 1,
  },
  monoValue: {
    fontSize: 13,
    color: '#495057',
    fontFamily: 'monospace',
  },
  chevron: {
    fontSize: 18,
    color: '#ADB5BD',
  },
});
