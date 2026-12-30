import { Platform, Vibration } from 'react-native';

/**
 * Fires a subtle tactile tick when crossing a gesture threshold (e.g. swipe-to-save).
 * Uses built-in React Native Vibration on native platforms; safe no-op on Web.
 */
export function triggerThresholdHaptic(): void {
  if (Platform.OS === 'android') {
    Vibration.vibrate(12);
  } else if (Platform.OS === 'ios') {
    Vibration.vibrate(10);
  }
}

/**
 * Fires a crisp confirmation pulse when a gesture-triggered save completes.
 */
export function triggerSuccessHaptic(): void {
  if (Platform.OS === 'android') {
    Vibration.vibrate(20);
  } else if (Platform.OS === 'ios') {
    Vibration.vibrate(15);
  }
}
