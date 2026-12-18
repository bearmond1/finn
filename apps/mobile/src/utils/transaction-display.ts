import type { Transaction, TransactionType } from '@/db/types';

export interface TransactionAppearance {
  sign: '+' | '-' | '';
  amountColor: string;
  icon: string;
}

export function getTransactionAppearance(
  type: TransactionType,
  opts?: { isTransferIn?: boolean; categoryIcon?: string | null }
): TransactionAppearance {
  if (type === 'income') {
    return {
      sign: '+',
      amountColor: '#2E7D32',
      icon: opts?.categoryIcon || '💰',
    };
  }
  if (type === 'transfer') {
    if (opts?.isTransferIn) {
      return { sign: '+', amountColor: '#2E7D32', icon: '🔁' };
    }
    return { sign: '-', amountColor: '#1976D2', icon: '🔁' };
  }
  return {
    sign: '-',
    amountColor: '#D32F2F',
    icon: opts?.categoryIcon || '💸',
  };
}

export function getTransactionTitle(
  txn: Pick<Transaction, 'type' | 'payee' | 'category_name' | 'account_id' | 'account_name' | 'to_account_id' | 'to_account_name'>,
  perspectiveAccountId?: string | null
): string {
  if (txn.type === 'transfer') {
    if (perspectiveAccountId && txn.to_account_id === perspectiveAccountId) {
      return `Transfer from ${txn.account_name || 'Account'}`;
    }
    if (txn.to_account_name) {
      return `Transfer to ${txn.to_account_name}`;
    }
    return 'Transfer';
  }
  return txn.payee || txn.category_name || 'Transaction';
}
