import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { InteractionTokens, Palette, Radii, Typography } from '@/constants/theme';

interface SheetHeaderProps {
  title: string;
  leftBadge?: React.ReactNode;
  rightAction?: React.ReactNode;
  onClose: () => void;
}

/**
 * Standardized header for all `KeyboardSheetModal` bottom sheets.
 * Renders a bold title, optional secondary badge/action, and a neutral 36x36 `✕` close button
 * with >= 44 dp touch target via `hitSlop`, keeping `#007AFF` reserved for primary CTAs.
 */
export function SheetHeader({ title, leftBadge, rightAction, onClose }: SheetHeaderProps) {
  return (
    <View style={styles.headerRow}>
      <View style={styles.titleWrap}>
        {leftBadge}
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
      </View>

      <View style={styles.actionsWrap}>
        {rightAction}
        <Pressable
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Close sheet"
          style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          onPress={onClose}>
          <Text style={styles.closeGlyph}>✕</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
    gap: 10,
  },
  titleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  title: {
    ...Typography.sheetTitle,
    color: Palette.text,
    flexShrink: 1,
  },
  actionsWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: Radii.pill,
    backgroundColor: Palette.surfaceSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeGlyph: {
    fontSize: 14,
    fontWeight: '700',
    color: Palette.textSecondary,
  },
  pressed: {
    opacity: InteractionTokens.pressedOpacity,
  },
});
