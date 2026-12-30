import React, { ComponentRef } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { InteractionTokens, Palette, Radii, Shadows } from '@/constants/theme';
import { isPrefilledZero } from '@/utils/format';

interface SwipeAmountCardProps {
  currencyLabel: string;
  onPressCurrency?: () => void;
  isForeignCurrency?: boolean;
  conversionPreview?: string | null;
  convertedPreviewLabel?: string | null;
  ratePreviewLabel?: string | null;
  onPressEditConverted?: () => void;
  onPressEditRate?: () => void;
  amountStr: string;
  onChangeAmount: (next: string) => void;
  hasValidAmount: boolean;
  swipeX: Animated.Value;
  swipeReady: boolean;
  amountInputRef: React.RefObject<ComponentRef<typeof TextInput> | null>;
}

export function SwipeAmountCard({
  currencyLabel,
  onPressCurrency,
  isForeignCurrency = false,
  conversionPreview,
  convertedPreviewLabel,
  ratePreviewLabel,
  onPressEditConverted,
  onPressEditRate,
  amountStr,
  onChangeAmount,
  hasValidAmount,
  swipeX,
  swipeReady,
  amountInputRef,
}: SwipeAmountCardProps) {
  return (
    <View style={styles.wrapper}>
      {hasValidAmount ? (
        <View style={[styles.swipeBackdrop, swipeReady && styles.swipeBackdropReady]}>
          <Text style={styles.swipeBackdropText}>
            {swipeReady ? '✓ Release to Save' : '← Swipe Left'}
          </Text>
        </View>
      ) : null}

      <Animated.View style={{ transform: [{ translateX: swipeX }] }}>
        <Pressable
          style={styles.card}
          onPress={() => amountInputRef.current?.focus()}>
          <View style={styles.inputRow}>
            {onPressCurrency ? (
              <Pressable
                hitSlop={6}
                style={[styles.currencyBtn, isForeignCurrency && styles.currencyBtnForeign]}
                accessibilityRole="button"
                accessibilityLabel={`Transaction currency ${currencyLabel}. Tap to change.`}
                onPress={onPressCurrency}>
                <Text
                  style={[
                    styles.currencyBtnText,
                    isForeignCurrency && styles.currencyBtnTextForeign,
                  ]}>
                  {currencyLabel}
                </Text>
                <Text
                  style={[
                    styles.currencyChevron,
                    isForeignCurrency && styles.currencyBtnTextForeign,
                  ]}>
                  ▾
                </Text>
              </Pressable>
            ) : (
              <Text style={styles.currencySymbol}>{currencyLabel}</Text>
            )}
            <TextInput
              ref={amountInputRef}
              style={styles.amountInput}
              keyboardType="decimal-pad"
              showSoftInputOnFocus
              placeholder="0.00"
              placeholderTextColor={Palette.textDisabled}
              value={amountStr}
              onChangeText={onChangeAmount}
              onFocus={() => {
                if (isPrefilledZero(amountStr)) {
                  onChangeAmount('');
                }
              }}
              autoFocus
            />
          </View>

          {isForeignCurrency && (convertedPreviewLabel || ratePreviewLabel) ? (
            <View style={styles.fxRow}>
              {convertedPreviewLabel && onPressEditConverted ? (
                <Pressable
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="Edit converted amount"
                  style={({ pressed }) => [styles.fxPill, pressed && styles.pressed]}
                  onPress={onPressEditConverted}>
                  <Text style={styles.fxPillText}>{convertedPreviewLabel} ✎</Text>
                </Pressable>
              ) : null}
              {ratePreviewLabel ? (
                <Pressable
                  hitSlop={6}
                  disabled={!onPressEditRate}
                  accessibilityRole="button"
                  accessibilityLabel="Edit conversion rate"
                  style={({ pressed }) => [styles.fxPill, pressed && styles.pressed]}
                  onPress={onPressEditRate}>
                  <Text style={styles.fxPillText}>
                    {ratePreviewLabel}
                    {onPressEditRate ? ' ✎' : ''}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : conversionPreview ? (
            <Text style={styles.conversionPreview}>{conversionPreview}</Text>
          ) : null}

          {hasValidAmount ? (
            <Text style={styles.swipeHint}>← Swipe left to save record</Text>
          ) : null}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'relative',
    marginBottom: 16,
  },
  swipeBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: Palette.primary,
    borderRadius: Radii.cardLg,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 20,
  },
  swipeBackdropReady: {
    backgroundColor: Palette.income,
  },
  swipeBackdropText: {
    color: Palette.textInverse,
    fontWeight: '700',
    fontSize: 14,
  },
  card: {
    backgroundColor: Palette.surface,
    borderRadius: Radii.cardLg,
    paddingHorizontal: 18,
    paddingVertical: 16,
    borderWidth: 1,
    borderColor: Palette.borderSubtle,
    ...Shadows.card,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  currencySymbol: {
    fontSize: 22,
    fontWeight: '700',
    color: Palette.textMuted,
  },
  currencyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Palette.surfaceSubtle,
    borderWidth: 1,
    borderColor: Palette.border,
    borderRadius: Radii.input,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  currencyBtnForeign: {
    backgroundColor: Palette.primarySoft,
    borderColor: Palette.primary,
  },
  currencyBtnText: {
    fontSize: 18,
    fontWeight: '800',
    color: Palette.textSecondary,
  },
  currencyBtnTextForeign: {
    color: Palette.primary,
  },
  currencyChevron: {
    fontSize: 13,
    fontWeight: '700',
    color: Palette.textMuted,
  },
  fxRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
  },
  fxPill: {
    backgroundColor: Palette.primarySoft,
    borderRadius: Radii.sm,
    paddingVertical: 4,
    paddingHorizontal: 9,
  },
  fxPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: Palette.primary,
  },
  pressed: {
    opacity: InteractionTokens.pressedOpacity,
  },
  conversionPreview: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: '600',
    color: Palette.primary,
  },
  amountInput: {
    flex: 1,
    fontSize: 34,
    fontWeight: '800',
    color: Palette.text,
    padding: 0,
  },
  swipeHint: {
    marginTop: 6,
    fontSize: 11,
    color: Palette.textSubtle,
    textAlign: 'right',
    fontWeight: '600',
  },
});
