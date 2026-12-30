import React, { useEffect, useRef, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { Palette, Radii, Shadows } from '@/constants/theme';
import { dismissToast, subscribeToast, type ToastPayload } from '@/utils/toast';

/**
 * Global floating snackbar rendered at root layout level.
 * Positioned above both the bottom tab bar and Feed's bottom-right `+` FAB.
 */
export function ToastHost() {
  const [toast, setToast] = useState<ToastPayload | null>(null);
  const [opacity] = useState(() => new Animated.Value(0));
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return subscribeToast((next) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setToast(next);
      if (next) {
        opacity.setValue(0);
        Animated.timing(opacity, {
          toValue: 1,
          duration: 160,
          useNativeDriver: true,
        }).start();
        timerRef.current = setTimeout(() => {
          dismissToast(next.id);
        }, next.durationMs ?? 3000);
      }
    });
  }, [opacity]);

  if (!toast) return null;

  const accentColor =
    toast.tone === 'success'
      ? '#69DB7C'
      : toast.tone === 'warning'
        ? '#FFD43B'
        : toast.tone === 'danger'
          ? '#FF8787'
          : '#74C0FC';

  return (
    <View pointerEvents="box-none" style={styles.hostWrap}>
      <Animated.View style={[styles.banner, { opacity }]}>
        <Text style={styles.message} numberOfLines={2}>
          {toast.message}
        </Text>
        {toast.actionLabel && toast.onAction ? (
          <Pressable
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={toast.actionLabel}
            style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
            onPress={() => {
              const fn = toast.onAction;
              const id = toast.id;
              dismissToast(id);
              fn?.();
            }}>
            <Text style={[styles.actionText, { color: accentColor }]}>{toast.actionLabel}</Text>
          </Pressable>
        ) : (
          <Pressable
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Dismiss notification"
            onPress={() => dismissToast(toast.id)}>
            <Text style={styles.closeGlyph}>✕</Text>
          </Pressable>
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  hostWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: Platform.OS === 'web' ? 88 : 96,
    alignItems: 'center',
    zIndex: 999,
  },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    width: '100%',
    maxWidth: 460,
    backgroundColor: Palette.text,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: Radii.chip,
    ...Shadows.card,
  },
  message: {
    flex: 1,
    color: Palette.textInverse,
    fontSize: 13,
    fontWeight: '600',
  },
  actionBtn: {
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: Radii.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  actionText: {
    fontSize: 13,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  closeGlyph: {
    color: Palette.textPlaceholder,
    fontSize: 13,
    fontWeight: '700',
    paddingHorizontal: 4,
  },
  pressed: {
    opacity: 0.75,
  },
});
