import type { AccountType } from '@/db/types';

export const ACCOUNT_TYPES: Array<{ value: AccountType; label: string; icon: string }> = [
  { value: 'checking', label: 'Checking', icon: '💳' },
  { value: 'savings', label: 'Savings', icon: '🏦' },
  { value: 'cash', label: 'Cash', icon: '💵' },
  { value: 'credit', label: 'Credit', icon: '💳' },
  { value: 'investment', label: 'Investment', icon: '📈' },
];
