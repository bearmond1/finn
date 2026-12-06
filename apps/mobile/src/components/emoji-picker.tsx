import React, { useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

interface EmojiPickerProps {
  value: string;
  onChange: (emoji: string) => void;
}

const EMOJI_GROUPS: Array<{ key: string; label: string; icon: string; items: string[] }> = [
  {
    key: 'food',
    label: 'Food',
    icon: '🍔',
    items: [
      '🍔', '🍕', '🛒', '☕', '🍽️', '🥡', '🥗', '🍣', '🥐', '🍰',
      '🍺', '🍷', '🍸', '🧋', '🍦', '🍎', '🥑', '🥩', '🍜', '🛵',
    ],
  },
  {
    key: 'transport',
    label: 'Transit',
    icon: '🚗',
    items: [
      '🚗', '⛽', '🚌', '🚕', '🚇', '🚆', '✈️', '🚲', '🛴', '🅿️',
      '🛣️', '🛠️', '🚢', '🏍️', '🚁', '🗺️',
    ],
  },
  {
    key: 'home',
    label: 'Home',
    icon: '🏠',
    items: [
      '🏠', '🔑', '💡', '⚡', '💧', '🔥', '🌐', '📱', '🛋️', '🧹',
      '🪴', '🔧', '🗑️', '🧺', '🛏️', '📺',
    ],
  },
  {
    key: 'shop',
    label: 'Shop',
    icon: '🛍️',
    items: [
      '🛍️', '👕', '👟', '👗', '🕶️', '⌚', '💻', '🎧', '📷', '🎁',
      '💄', '💍', '🧸', '📦', '🏷️', '🧴',
    ],
  },
  {
    key: 'health',
    label: 'Health',
    icon: '🏥',
    items: [
      '🏥', '💊', '🦷', '👓', '🩺', '🏋️', '🧘', '🏃', '💆', '💈',
      '🩹', '🧬', '🏊', '🚴',
    ],
  },
  {
    key: 'fun',
    label: 'Fun',
    icon: '🎉',
    items: [
      '🎉', '🎬', '🎵', '🎮', '📚', '🎨', '🎟️', '🏖️', '🏕️', '⛷️',
      '🎳', '🎤', '🎲', '🎭', '⚽', '🎾',
    ],
  },
  {
    key: 'money',
    label: 'Money',
    icon: '💰',
    items: [
      '💰', '💼', '💵', '💳', '🏦', '📈', '🪙', '💎', '🧾', '📜',
      '🛡️', '🔄', '➕', '🎓', '🐾', '👶', '❤️', '⭐',
    ],
  },
];

function extractLastEmojiGrapheme(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  // Use Intl.Segmenter if available so ZWJ / skin-tone emojis stay intact
  const IntlAny = Intl as any;
  if (typeof IntlAny?.Segmenter === 'function') {
    const seg = new IntlAny.Segmenter(undefined, { granularity: 'grapheme' });
    const parts = Array.from(seg.segment(trimmed), (s: any) => s.segment as string);
    return parts.length > 0 ? parts[parts.length - 1] : trimmed;
  }
  return trimmed.slice(0, 8);
}

export function EmojiPicker({ value, onChange }: EmojiPickerProps) {
  const [activeGroup, setActiveGroup] = useState(EMOJI_GROUPS[0].key);
  const currentGroup = EMOJI_GROUPS.find((g) => g.key === activeGroup) || EMOJI_GROUPS[0];

  return (
    <View style={styles.wrap}>
      <View style={styles.previewRow}>
        <View style={styles.previewBadge}>
          <Text style={styles.previewEmoji}>{value || '🏷️'}</Text>
        </View>
        <TextInput
          style={styles.customInput}
          value={value}
          onChangeText={(txt) => {
            if (!txt) {
              onChange('');
              return;
            }
            onChange(extractLastEmojiGrapheme(txt));
          }}
          placeholder="Tap to type any emoji from keyboard"
          placeholderTextColor="#ADB5BD"
          autoCorrect={false}
          autoCapitalize="none"
        />
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.tabRow}>
        {EMOJI_GROUPS.map((g) => (
          <TouchableOpacity
            key={g.key}
            style={[styles.tabChip, activeGroup === g.key && styles.tabChipActive]}
            onPress={() => setActiveGroup(g.key)}>
            <Text style={styles.tabIcon}>{g.icon}</Text>
            <Text
              style={[
                styles.tabLabel,
                activeGroup === g.key && styles.tabLabelActive,
              ]}>
              {g.label}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <View style={styles.grid}>
        {currentGroup.items.map((em) => (
          <TouchableOpacity
            key={em}
            style={[styles.cell, value === em && styles.cellActive]}
            onPress={() => onChange(em)}>
            <Text style={styles.cellEmoji}>{em}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 10,
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  previewBadge: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: '#F1F3F5',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#DEE2E6',
  },
  previewEmoji: {
    fontSize: 26,
  },
  customInput: {
    flex: 1,
    backgroundColor: '#F8F9FA',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 15,
    color: '#212529',
  },
  tabRow: {
    gap: 6,
  },
  tabChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 14,
    backgroundColor: '#F1F3F5',
    gap: 4,
  },
  tabChipActive: {
    backgroundColor: '#212529',
  },
  tabIcon: {
    fontSize: 13,
  },
  tabLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#495057',
  },
  tabLabelActive: {
    color: '#FFFFFF',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  cell: {
    width: 42,
    height: 42,
    borderRadius: 11,
    backgroundColor: '#F8F9FA',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E9ECEF',
  },
  cellActive: {
    borderColor: '#007AFF',
    backgroundColor: '#E7F1FF',
  },
  cellEmoji: {
    fontSize: 21,
  },
});
