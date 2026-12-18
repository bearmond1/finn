import { PermissionsAndroid, Platform } from 'react-native';
import * as Location from 'expo-location';

import { listSmsBindings } from '@/db/sms-bindings';
import { FinnSmsNative, NativeSmsThread } from '../../modules/finn-sms';

let receiveSmsPromptedThisSession = false;

export function isAndroidSmsSupported(): boolean {
  return Platform.OS === 'android' && Boolean(FinnSmsNative);
}

export async function checkSmsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
  } catch {
    return false;
  }
}

export async function requestSmsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const readGranted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
    const receiveGranted = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.RECEIVE_SMS
    );
    if (readGranted && receiveGranted) return true;

    const results = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.READ_SMS,
      PermissionsAndroid.PERMISSIONS.RECEIVE_SMS,
    ]);
    return (
      results[PermissionsAndroid.PERMISSIONS.READ_SMS] === PermissionsAndroid.RESULTS.GRANTED
    );
  } catch {
    return false;
  }
}

export async function ensureReceiveSmsPermissionOnce(): Promise<void> {
  if (Platform.OS !== 'android' || receiveSmsPromptedThisSession) return;
  try {
    const granted = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS);
    if (granted) {
      receiveSmsPromptedThisSession = true;
      return;
    }
    receiveSmsPromptedThisSession = true;
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS);
  } catch {
    // Best effort
  }
}

export async function syncWatchedSmsSenders(): Promise<void> {
  if (!isAndroidSmsSupported() || !FinnSmsNative) return;
  try {
    const bindings = listSmsBindings();
    const senders = Array.from(
      new Set(bindings.map((b) => b.sender_address.trim()).filter(Boolean))
    );
    await FinnSmsNative.setWatchedSenders(senders);
  } catch (e) {
    console.warn('Could not sync watched SMS senders:', e);
  }
}

export async function checkBackgroundLocationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const perm = await Location.getBackgroundPermissionsAsync();
    return perm.status === 'granted';
  } catch {
    return false;
  }
}

export async function requestBackgroundLocationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const fg = await Location.getForegroundPermissionsAsync();
    if (fg.status !== 'granted') {
      const reqFg = await Location.requestForegroundPermissionsAsync();
      if (reqFg.status !== 'granted') return false;
    }
    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status === 'granted') return true;
    const reqBg = await Location.requestBackgroundPermissionsAsync();
    return reqBg.status === 'granted';
  } catch {
    return false;
  }
}

export async function fetchDeviceSmsThreads(maxScan = 3000): Promise<NativeSmsThread[]> {
  if (!FinnSmsNative) return [];
  const granted = await requestSmsPermission();
  if (!granted) {
    throw new Error('SMS permission is required to list threads.');
  }
  return FinnSmsNative.listThreads(maxScan);
}
