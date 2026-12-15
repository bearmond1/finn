import { requireOptionalNativeModule } from 'expo-modules-core';

export interface NativeSmsThread {
  threadId: string;
  address: string;
  messageCount: number;
  unreadCount: number;
  latestDateMs: number;
  latestBody: string;
  sampleBodies: string[];
}

export interface NativeSmsMessage {
  id: string;
  threadId: string;
  address: string;
  body: string;
  dateMs: number;
  dateSentMs: number;
}

export interface NativeSmsCapturedLocation {
  sender: string;
  receivedAtMs: number;
  smsTimestampMs: number;
  bodySnippet: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
}

interface FinnSmsNativeModule {
  listThreads(maxScan: number): Promise<NativeSmsThread[]>;
  listMessages(
    threadId: string,
    address: string,
    sinceDateMs: number,
    limit: number
  ): Promise<NativeSmsMessage[]>;
  setWatchedSenders(senders: string[]): Promise<void>;
  getCapturedLocations(): Promise<NativeSmsCapturedLocation[]>;
}

export const FinnSmsNative = requireOptionalNativeModule<FinnSmsNativeModule>('FinnSms');
