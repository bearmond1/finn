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
  recurring_id?: string | null;
  created_at: string;
  updated_at: string;
  is_deleted: boolean;
  // Joins
  account_name?: string;
  account_currency?: string;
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

export interface AccountSmsBinding {
  account_id: string;
  thread_id: string;
  sender_address: string;
  min_date_ms: number;
  last_sms_balance?: number | null;
  last_sms_balance_currency?: string | null;
  last_sms_balance_date_ms?: number | null;
  dismissed_balance_date_ms?: number | null;
  created_at: string;
  updated_at: string;
}

export type SmsSuggestionStatus =
  | 'pending'
  | 'accepted'
  | 'dismissed'
  | 'reversed'
  | 'matched_existing';

export interface SmsSuggestion {
  id: string;
  sms_id: string;
  account_id: string;
  sender_address: string;
  sms_date_ms: number;
  date: string;
  time: string;
  type: TransactionType;
  amount: number;
  currency: string;
  original_amount?: number | null;
  original_currency?: string | null;
  merchant?: string | null;
  merchant_raw?: string | null;
  category_id?: string | null;
  predicted_category_id?: string | null;
  remaining_balance?: number | null;
  balance_currency?: string | null;
  note?: string | null;
  raw_body: string;
  rule_id: string;
  status: SmsSuggestionStatus;
  transaction_id?: string | null;
  duplicate_of_txn_id?: string | null;
  location_name?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  created_at: string;
  updated_at: string;
  // Joins
  account_name?: string;
  account_icon?: string | null;
  category_name?: string | null;
  category_icon?: string | null;
  duplicate_txn_amount?: number | null;
  duplicate_txn_date?: string | null;
  duplicate_txn_time?: string | null;
  duplicate_txn_payee?: string | null;
}

export interface AccountBalanceWarning {
  account_id: string;
  account_name: string;
  account_icon: string | null;
  currency: string;
  app_balance: number;
  sms_balance: number;
  diff: number; // unexplained residual (sms_balance - (app_balance + accounted_pending_delta))
  pending_delta?: number; // net delta of pending SMS suggestions accounted for
  sms_date_ms: number;
  sender_address: string;
}

export type PredictionCorrectionSource = 'manual_add' | 'sms_suggestion';
export type PredictionCorrectionField = 'account' | 'type' | 'category' | 'amount';

export interface PredictionCorrection {
  id: string;
  source: PredictionCorrectionSource;
  field: PredictionCorrectionField;
  predicted_value: string | null;
  corrected_value: string | null;
  context_json: string | null;
  transaction_id: string | null;
  sms_suggestion_id: string | null;
  created_at: string;
}

export interface ImportBackupCheckpoint {
  id: string;
  label: string;
  reason: string;
  accounts_count: number;
  categories_count: number;
  transactions_count: number;
  created_at: string;
}

export interface SyncMeta {
  device_id: string;
  server_url: string;
  auth_token?: string | null;
  auth_email?: string | null;
  last_sync_at?: string | null;
}
