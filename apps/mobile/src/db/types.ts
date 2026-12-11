export type AccountType = 'checking' | 'savings' | 'credit' | 'cash' | 'investment';
export type TransactionType = 'expense' | 'income' | 'transfer';
export type CategoryKind = 'expense' | 'income';
export type RecurringFrequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Account {
  id: string;
  name: string;
  type: AccountType;
  currency: string;
  initial_balance: number;
  color?: string | null;
  icon?: string | null;
  note?: string | null;
  archived: boolean;
  created_at: string;
  updated_at: string;
  balance?: number; // Calculated balance
}

export interface Category {
  id: string;
  name: string;
  parent_id?: string | null;
  icon?: string | null;
  color?: string | null;
  kind?: CategoryKind | null;
  is_system: boolean;
  archived: boolean;
  created_at?: string;
  updated_at?: string;
  usage_count?: number;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  amount: number;
  currency: string;
  exchange_rate: number;
  converted_amount: number;
  account_id: string;
  to_account_id?: string | null;
  category_id?: string | null;
  date: string;
  time?: string | null;
  timezone?: string | null;
  timestamp_unix: number;
  payee?: string | null;
  note?: string | null;
  tags?: string; // JSON array string
  attachments?: string | null;
  location_name?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  created_at: string;
  updated_at: string;
  is_deleted: boolean;
  // Joins
  account_name?: string;
  to_account_name?: string | null;
  category_name?: string;
  category_icon?: string;
  category_path?: string | null;
}

export interface RecurringTransaction {
  id: string;
  series_id: string;
  type: TransactionType;
  amount: number;
  currency: string;
  account_id: string;
  to_account_id?: string | null;
  category_id?: string | null;
  payee?: string | null;
  note?: string | null;
  frequency: RecurringFrequency;
  interval_count: number;
  anchor_date: string; // YYYY-MM-DD
  scheduled_time?: string | null; // HH:MM:SS or null (all day)
  timezone?: string | null;
  end_date?: string | null; // YYYY-MM-DD set on closed schedule when shifted & altered
  next_due_date: string; // YYYY-MM-DD
  next_override_date?: string | null; // YYYY-MM-DD set when shifted & keeping schedule
  auto_submit: boolean; // true = auto-submitted, false = requires approval
  active: boolean;
  created_at: string;
  updated_at: string;
  // Joins & computed fields
  account_name?: string;
  account_icon?: string | null;
  to_account_name?: string | null;
  category_name?: string | null;
  category_icon?: string | null;
  effective_next_date: string; // next_override_date || next_due_date
}

export interface SyncMeta {
  device_id: string;
  server_url: string;
  auth_token?: string | null;
  auth_email?: string | null;
  last_sync_at?: string | null;
}
