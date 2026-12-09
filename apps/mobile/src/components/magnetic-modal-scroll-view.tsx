import React, { useState } from 'react';
import { ScrollView, ScrollViewProps, View } from 'react-native';

import { useMagneticScroll } from '@/hooks/use-magnetic-scroll';

/**
 * Keyboard-safe modal ScrollView with 0.5-viewport magnetic overscroll.
 * Measures natural content height so short modals never stretch into blank space
 * at rest, while still allowing smooth overscroll past the bottom controls.
 */
export function MagneticModalScrollView({
  children,
  style,
  contentContainerStyle,
  ...rest
}: ScrollViewProps) {
  const magnetic = useMagneticScroll();
  const [naturalHeight, setNaturalHeight] = useState<number | null>(null);

  return (
    <ScrollView
      ref={magnetic.scrollRef}
      {...magnetic.scrollProps}
      style={[naturalHeight !== null ? { maxHeight: naturalHeight } : undefined, style]}
      contentContainerStyle={[
        contentContainerStyle,
        { paddingBottom: naturalHeight !== null ? magnetic.spacerHeight : 0 },
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      {...rest}>
      <View
        onLayout={(e) => {
          const h = Math.ceil(e.nativeEvent.layout.height);
          if (h > 0 && (naturalHeight === null || Math.abs(h - naturalHeight) > 2)) {
            setNaturalHeight(h);
          }
        }}>
        {children}
      </View>
    </ScrollView>
  );
}
