import React, { useEffect, useState } from 'react';
import {
  Dimensions,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScaledSize,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';

import { Palette, Radii, Space } from '@/constants/theme';

interface KeyboardSheetModalProps {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  sheetStyle?: StyleProp<ViewStyle>;
  maxHeightRatio?: number;
  fillHeight?: boolean;
}

/**
 * Keyboard-safe bottom-sheet Modal required for all existing and future mobile modals.
 * Adjusts height and bottom offset cleanly for the soft keyboard on both Android & iOS
 * without dismissing the modal or obscuring focused inputs.
 */
export function KeyboardSheetModal({
  visible,
  onClose,
  children,
  sheetStyle,
  maxHeightRatio = 0.88,
  fillHeight = false,
}: KeyboardSheetModalProps) {
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [windowHeight, setWindowHeight] = useState(() => Dimensions.get('window').height);

  useEffect(() => {
    if (!visible) {
      setKeyboardHeight(0);
      return;
    }

    setWindowHeight(Dimensions.get('window').height);

    const dimSub = Dimensions.addEventListener('change', ({ window }: { window: ScaledSize }) => {
      setWindowHeight(window.height);
    });
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const showSub = Keyboard.addListener(showEvent, (e) => {
      setKeyboardHeight(e.endCoordinates?.height ?? 0);
    });
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setKeyboardHeight(0);
    });

    return () => {
      dimSub.remove();
      showSub.remove();
      hideSub.remove();
    };
  }, [visible]);

  if (!visible) {
    return null;
  }

  const availableHeight = Math.max(
    260,
    Math.min(
      Math.round(windowHeight * maxHeightRatio),
      Math.round(windowHeight - (Platform.OS === 'android' ? keyboardHeight : 0) - 40)
    )
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      statusBarTranslucent={false}
      onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={[
          styles.overlay,
          Platform.OS === 'android' && keyboardHeight > 0
            ? { paddingBottom: keyboardHeight }
            : null,
        ]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable
          style={styles.backdrop}
          onPress={() => {
            if (keyboardHeight > 0) {
              Keyboard.dismiss();
            } else {
              onClose();
            }
          }}
        />
        <View
          style={[
            styles.sheet,
            { maxHeight: availableHeight },
            fillHeight ? { height: availableHeight } : null,
            sheetStyle,
          ]}>
          <View style={styles.grabberRow} pointerEvents="none">
            <View style={styles.grabberBar} />
          </View>
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: Palette.overlay,
    justifyContent: 'flex-end',
  },
  backdrop: {
    flex: 1,
  },
  sheet: {
    backgroundColor: Palette.surface,
    borderTopLeftRadius: Radii.sheet,
    borderTopRightRadius: Radii.sheet,
    paddingTop: Space.md,
    paddingHorizontal: Space.xl,
    paddingBottom: Space.xxl,
  },
  grabberRow: {
    alignItems: 'center',
    marginBottom: Space.sm,
  },
  grabberBar: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: Palette.border,
  },
});
