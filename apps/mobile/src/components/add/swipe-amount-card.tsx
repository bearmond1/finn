import React, { ComponentRef } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { isPrefilledZero } from '@/utils/format';

interface SwipeAmountCardProps {
  currencyLabel: string;
  onPressCurrency?: () => void;
  isForeignCurrency?: boolean;
  conversionPreview?: string | null;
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
              placeholderTextColor="#CED4DA"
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
          {conversionPreview ? (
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
    backgroundColor: '#007AFF',
    borderRadius: 18,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 20,
  },
  swipeBackdropReady: {
    backgroundColor: '#2E7D32',
  },
  swipeBackdropText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingHorizontal: 18,
    paddingVertical: 16,
    borderWidth: 1,
    borderColor: '#E9ECEF',
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  currencySymbol: {
    fontSize: 22,
    fontWeight: '700',
    color: '#6C757D',
  },
  currencyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#F1F3F5',
    borderWidth: 1,
    borderColor: '#DEE2E6',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  currencyBtnForeign: {
    backgroundColor: '#E7F1FF',
    borderColor: '#007AFF',
  },
  currencyBtnText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#495057',
  },
  currencyBtnTextForeign: {
    color: '#007AFF',
  },
  currencyChevron: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6C757D',
  },
  conversionPreview: {
    marginTop: 8,
    fontSize: 12,
    fontWeight: '600',
    color: '#007AFF',
  },
  amountInput: {
    flex: 1,
    fontSize: 34,
    fontWeight: '800',
    color: '#212529',
    padding: 0,
  },
  swipeHint: {
    marginTop: 6,
    fontSize: 11,
    color: '#868E96',
    textAlign: 'right',
    fontWeight: '600',
  },
});
