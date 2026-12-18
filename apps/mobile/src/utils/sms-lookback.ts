import type { AccountTransactionStats } from '@/db/sms';
import { detectBankSender } from '@/services/sms-parser';
import { pad2 } from '@/utils/datetime';

export type LookbackPreset = 'since_last' | 'now' | 'today' | '7d' | '30d' | 'all';

export const BASE_LOOKBACK_OPTIONS: Array<{ key: LookbackPreset; label: string }> = [
  { key: '7d', label: 'Last 7 days' },
  { key: 'today', label: 'Today' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'all', label: 'All SMS' },
  { key: 'now', label: 'From now' },
];

export function computeMinDateMs(
  preset: LookbackPreset,
  stats: AccountTransactionStats | null
): number {
  const now = new Date();
  if (preset === 'since_last' && stats?.latestTimestampUnix) {
    return stats.latestTimestampUnix * 1000;
  }
  if (preset === 'now') return now.getTime();
  if (preset === 'today') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    return start.getTime();
  }
  if (preset === '7d') return now.getTime() - 7 * 24 * 60 * 60 * 1000;
  if (preset === '30d') return now.getTime() - 30 * 24 * 60 * 60 * 1000;
  return 0;
}

export function formatInboxTimestamp(epochMs: number): string {
  if (!epochMs) return '';
  const d = new Date(epochMs);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${String(d.getFullYear()).slice(-2)}`;
}

export function getSmsAvatarLabel(address: string): { text: string; bg: string; fg: string } {
  const bank = detectBankSender(address);
  if (bank.bank === 'tbc') {
    return { text: 'TBC', bg: '#E3F2FD', fg: '#0277BD' };
  }
  if (bank.bank === 'credo') {
    return { text: 'CB', bg: '#FBE9E7', fg: '#D84315' };
  }
  const letters = address.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return {
    text: letters.slice(0, 2) || '💬',
    bg: '#F1F3F5',
    fg: '#495057',
  };
}
