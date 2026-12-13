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

interface FinnSmsNativeModule {
  listThreads(maxScan: number): Promise<NativeSmsThread[]>;
  listMessages(
    threadId: string,
    address: string,
    sinceDateMs: number,
    limit: number
  ): Promise<NativeSmsMessage[]>;
}

export const FinnSmsNative = requireOptionalNativeModule<FinnSmsNativeModule>('FinnSms');
