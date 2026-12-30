import type {
  Account,
  AccountType,
  Category,
  CategoryKind,
  PredictionCorrectionField,
  PredictionCorrectionSource,
  RecurringFrequency,
  SmsSuggestionStatus,
  TransactionType,
} from './types';
import { isIncomeCategory } from './category-tree';
import {
  computeTimestampUnix,
  getSystemTimezoneString,
  isValidTimezoneOffset,
  isValidYmd,
  normalizeTimeString,
} from '../utils/datetime';

export const EXPORT_SCHEMA_VERSION = 'finn-mobile-export-v2';

export function isSecretMetaKey(key: string): boolean {
  return /token|secret|password/i.test(key);
}

export interface JoinedExportTransactionRow {
  id: string;
  date: string;
  time: string | null;
  timezone: string | null;
  timestamp_unix: number;
  type: TransactionType;
  amount: number;
  currency: string;
  exchange_rate?: number;
  converted_amount?: number;
  account_id: string;
  account_name: string;
  account_type: AccountType;
  account_currency: string;
  account_initial_balance: number;
  account_icon: string | null;
  account_color: string | null;
  account_note: string | null;
  to_account_id: string | null;
  to_account_name: string | null;
  to_account_type: AccountType | null;
  to_account_currency: string | null;
  to_account_initial_balance: number | null;
  category_id: string | null;
  category_name: string | null;
  category_kind: CategoryKind | null;
  category_icon: string | null;
  category_color: string | null;
  parent_category_id: string | null;
  parent_category_name: string | null;
  parent_category_icon: string | null;
  parent_category_color: string | null;
  category_path: string | null;
  payee: string | null;
  note: string | null;
  tags: string[];
  attachments: string[] | null;
  location_name: string | null;
  latitude: number | null;
  longitude: number | null;
  recurring_id: string | null;
  recurring_frequency: string | null;
  recurring_interval: number | null;
  recurring_anchor_date: string | null;
  created_at: string;
  updated_at: string;
  is_deleted: boolean;
}

export interface ExportCategoryRecord {
  id: string;
  name: string;
  parent_id: string | null;
  parent_name: string | null;
  category_path: string;
  icon: string | null;
  color: string | null;
  kind: CategoryKind;
  is_system: boolean;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface ExportRecurringTransactionRecord {
  id: string;
  series_id: string;
  type: TransactionType;
  amount: number;
  currency: string;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  payee: string | null;
  note: string | null;
  frequency: RecurringFrequency;
  interval_count: number;
  anchor_date: string;
  scheduled_time: string | null;
  timezone: string | null;
  end_date: string | null;
  next_due_date: string;
  next_override_date: string | null;
  auto_submit: boolean;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface ExportPredictionCorrectionRecord {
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

export interface ExportAccountSmsBindingRecord {
  account_id: string;
  thread_id: string;
  sender_address: string;
  min_date_ms: number;
  last_sms_balance: number | null;
  last_sms_balance_currency: string | null;
  last_sms_balance_date_ms: number | null;
  dismissed_balance_date_ms: number | null;
  created_at: string;
  updated_at: string;
}

export interface ExportSmsSuggestionRecord {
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
  original_amount: number | null;
  original_currency: string | null;
  merchant: string | null;
  merchant_raw: string | null;
  category_id: string | null;
  predicted_category_id: string | null;
  remaining_balance: number | null;
  balance_currency: string | null;
  note: string | null;
  raw_body: string;
  rule_id: string;
  status: SmsSuggestionStatus;
  transaction_id: string | null;
  duplicate_of_txn_id: string | null;
  location_name: string | null;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
  updated_at: string;
}

export interface ExportBundleJson {
  schema_version: string;
  exported_at: string;
  accounts: Array<{
    id: string;
    name: string;
    type: AccountType;
    currency: string;
    initial_balance: number;
    color: string | null;
    icon: string | null;
    note: string | null;
    archived: boolean;
    created_at: string;
    updated_at: string;
  }>;
  categories: ExportCategoryRecord[];
  transactions: JoinedExportTransactionRow[];
  recurring_transactions: ExportRecurringTransactionRecord[];
  prediction_corrections: ExportPredictionCorrectionRecord[];
  account_sms_bindings: ExportAccountSmsBindingRecord[];
  sms_suggestions: ExportSmsSuggestionRecord[];
  settings: Record<string, string>;
}

export interface NormalizedImportAccount {
  id: string;
  name: string;
  type: AccountType;
  currency: string;
  initial_balance: number;
  color: string | null;
  icon: string | null;
  note: string | null;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface NormalizedImportCategory {
  id: string;
  name: string;
  parent_id: string | null;
  icon: string | null;
  color: string | null;
  kind: CategoryKind;
  is_system: boolean;
  archived: boolean;
  created_at: string;
  updated_at: string;
}

export interface NormalizedImportTransaction {
  id: string;
  type: TransactionType;
  amount: number;
  currency: string;
  exchange_rate: number;
  converted_amount: number;
  account_id: string;
  to_account_id: string | null;
  category_id: string | null;
  date: string;
  time: string;
  timezone: string;
  timestamp_unix: number;
  payee: string | null;
  note: string | null;
  tags: string[];
  attachments: string[] | null;
  location_name: string | null;
  latitude: number | null;
  longitude: number | null;
  recurring_id: string | null;
  created_at: string;
  updated_at: string;
  is_deleted: boolean;
}

export interface NormalizedImportPlan {
  format: 'csv' | 'json';
  accounts: NormalizedImportAccount[];
  categories: NormalizedImportCategory[];
  transactions: NormalizedImportTransaction[];
  recurring_transactions: ExportRecurringTransactionRecord[];
  hasRecurringTransactions: boolean;
  prediction_corrections: ExportPredictionCorrectionRecord[];
  hasPredictionCorrections: boolean;
  account_sms_bindings: ExportAccountSmsBindingRecord[];
  hasAccountSmsBindings: boolean;
  sms_suggestions: ExportSmsSuggestionRecord[];
  hasSmsSuggestions: boolean;
  settings: Record<string, string>;
  hasSettings: boolean;
  skippedRows: number;
  warnings: string[];
}

const VALID_ACCOUNT_TYPES = new Set<AccountType>([
  'checking',
  'savings',
  'credit',
  'cash',
  'investment',
]);

const VALID_FREQUENCIES = new Set<RecurringFrequency>([
  'daily',
  'weekly',
  'monthly',
  'yearly',
]);

const VALID_PRED_SOURCES = new Set<PredictionCorrectionSource>([
  'manual_add',
  'sms_suggestion',
]);

const VALID_PRED_FIELDS = new Set<PredictionCorrectionField>([
  'account',
  'type',
  'category',
  'amount',
]);

const VALID_SMS_STATUSES = new Set<SmsSuggestionStatus>([
  'pending',
  'accepted',
  'dismissed',
  'reversed',
  'matched_existing',
]);

export function serializeExportJson(bundle: ExportBundleJson): string {
  return JSON.stringify(bundle, null, 2);
}

/**
 * RFC 4180 CSV parser supporting quoted fields, escaped `""`, embedded newlines,
 * CRLF/LF line endings, and optional UTF-8 BOM (kept for external CSV imports).
 */
export function parseCsvTable(rawText: string): Array<Record<string, string>> {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.trim() !== '')) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) {
      rows.push(row);
    }
  }

  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim().toLowerCase());
  const records: Array<Record<string, string>> = [];
  for (let r = 1; r < rows.length; r++) {
    const rec: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      if (!headers[c]) continue;
      rec[headers[c]] = (rows[r][c] ?? '').trim();
    }
    records.push(rec);
  }
  return records;
}

function asStr(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function asNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

function asBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  const s = asStr(v).toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

function asAccountType(raw: string): AccountType {
  const lower = raw.trim().toLowerCase() as AccountType;
  return VALID_ACCOUNT_TYPES.has(lower) ? lower : 'checking';
}

function asTxnType(raw: string): TransactionType | null {
  const lower = raw.trim().toLowerCase();
  if (lower === 'expense' || lower === 'outflow' || lower === 'debit') return 'expense';
  if (lower === 'income' || lower === 'inflow' || lower === 'credit') return 'income';
  if (lower === 'transfer') return 'transfer';
  return null;
}

function normalizeDateYmd(raw: string): string | null {
  const clean = raw.trim();
  if (isValidYmd(clean)) return clean;
  // ISO datetime prefix YYYY-MM-DDT...
  const isoPrefix = /^(\d{4}-\d{2}-\d{2})[T\s]/.exec(clean);
  if (isoPrefix && isValidYmd(isoPrefix[1])) return isoPrefix[1];
  // DD/MM/YYYY or DD.MM.YYYY
  const dmy = /^(\d{2})[./](\d{2})[./](\d{4})$/.exec(clean);
  if (dmy) {
    const cand = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    if (isValidYmd(cand)) return cand;
  }
  return null;
}

function parseTagsValue(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.map((t) => String(t).trim()).filter(Boolean);
  }
  const s = asStr(raw);
  if (!s) return [];
  if (s.startsWith('[')) {
    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) {
        return arr.map((t) => String(t).trim()).filter(Boolean);
      }
    } catch {
      // fall through to delimiter split
    }
  }
  return s
    .split(/[;,]/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function parseAttachmentsValue(raw: unknown): string[] | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (Array.isArray(raw)) {
    const items = raw.map((item) => String(item).trim()).filter(Boolean);
    return items.length > 0 ? items : [];
  }
  const s = asStr(raw);
  if (!s) return null;
  if (s.startsWith('[')) {
    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr)) {
        return arr.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      return null;
    }
  }
  return [s];
}

/**
 * Parses JSON (full v2/v1 export or array) or external CSV import text and resolves
 * a consistent, FK-safe plan covering accounts, categories, transactions (including
 * attachments & soft deletes), recurring schedules, prediction corrections, SMS data,
 * and non-secret settings.
 */
export function buildNormalizedImportPlan(opts: {
  rawText: string;
  mode: 'merge' | 'overwrite';
  existingAccounts: Account[];
  existingCategories: Category[];
  idGenerator: () => string;
  nowIso?: string;
}): NormalizedImportPlan {
  const trimmed = opts.rawText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new Error('Import file is empty.');
  }

  const nowIso = opts.nowIso || new Date().toISOString();
  const defaultTz = getSystemTimezoneString();
  const warnings: string[] = [];

  let format: 'csv' | 'json' = 'csv';
  let rawAccounts: Array<Record<string, unknown>> = [];
  let rawCategories: Array<Record<string, unknown>> = [];
  let rawTxns: Array<Record<string, unknown>> = [];
  let rawRecurring: Array<Record<string, unknown>> = [];
  let hasRecurringTransactions = false;
  let rawPredictions: Array<Record<string, unknown>> = [];
  let hasPredictionCorrections = false;
  let rawSmsBindings: Array<Record<string, unknown>> = [];
  let hasAccountSmsBindings = false;
  let rawSmsSuggestions: Array<Record<string, unknown>> = [];
  let hasSmsSuggestions = false;
  let rawSettings: Record<string, unknown> = {};
  let hasSettings = false;

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    format = 'json';
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON file.');
    }
    if (Array.isArray(parsed)) {
      rawTxns = parsed.filter(
        (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')
      );
    } else if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      if (Array.isArray(obj.accounts)) {
        rawAccounts = obj.accounts.filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')
        );
      }
      if (Array.isArray(obj.categories)) {
        rawCategories = obj.categories.filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')
        );
      }
      if (Array.isArray(obj.transactions)) {
        rawTxns = obj.transactions.filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')
        );
      }
      if (Array.isArray(obj.recurring_transactions)) {
        hasRecurringTransactions = true;
        rawRecurring = obj.recurring_transactions.filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')
        );
      }
      if (Array.isArray(obj.prediction_corrections)) {
        hasPredictionCorrections = true;
        rawPredictions = obj.prediction_corrections.filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')
        );
      }
      if (Array.isArray(obj.account_sms_bindings)) {
        hasAccountSmsBindings = true;
        rawSmsBindings = obj.account_sms_bindings.filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')
        );
      }
      if (Array.isArray(obj.sms_suggestions)) {
        hasSmsSuggestions = true;
        rawSmsSuggestions = obj.sms_suggestions.filter(
          (x): x is Record<string, unknown> => Boolean(x && typeof x === 'object')
        );
      }
      if (obj.settings && typeof obj.settings === 'object' && !Array.isArray(obj.settings)) {
        hasSettings = true;
        rawSettings = obj.settings as Record<string, unknown>;
      }
    } else {
      throw new Error('Unsupported JSON structure. Expected an object or array of transactions.');
    }
  } else {
    format = 'csv';
    rawTxns = parseCsvTable(trimmed);
  }

  if (
    rawAccounts.length === 0 &&
    rawCategories.length === 0 &&
    rawTxns.length === 0 &&
    rawRecurring.length === 0 &&
    rawPredictions.length === 0 &&
    rawSmsBindings.length === 0 &&
    rawSmsSuggestions.length === 0 &&
    Object.keys(rawSettings).length === 0
  ) {
    throw new Error('No importable data found in the selected file.');
  }

  // -------------------------------------------------------------------------
  // Account registry (seeded from existing accounts only in merge mode)
  // -------------------------------------------------------------------------
  const accById = new Map<string, NormalizedImportAccount>();
  const accByNameCurr = new Map<string, NormalizedImportAccount>();
  const usedNames = new Map<string, string>(); // lowerName -> currency

  const registerAccount = (acc: NormalizedImportAccount) => {
    accById.set(acc.id, acc);
    accByNameCurr.set(`${acc.name.trim().toLowerCase()}|${acc.currency.toUpperCase()}`, acc);
    if (!usedNames.has(acc.name.trim().toLowerCase())) {
      usedNames.set(acc.name.trim().toLowerCase(), acc.currency.toUpperCase());
    }
  };

  if (opts.mode === 'merge') {
    for (const a of opts.existingAccounts) {
      registerAccount({
        id: a.id,
        name: a.name,
        type: a.type,
        currency: a.currency.toUpperCase(),
        initial_balance: Number(a.initial_balance || 0),
        color: a.color ?? null,
        icon: a.icon ?? '💳',
        note: a.note ?? null,
        archived: Boolean(a.archived),
        created_at: a.created_at,
        updated_at: a.updated_at,
      });
    }
  }

  for (const ra of rawAccounts) {
    const name = asStr(ra.name) || 'Imported Account';
    const currency = (asStr(ra.currency) || 'USD').toUpperCase().slice(0, 3);
    const id = asStr(ra.id) || opts.idGenerator();
    registerAccount({
      id,
      name,
      type: asAccountType(asStr(ra.type)),
      currency,
      initial_balance: asNum(ra.initial_balance) ?? 0,
      color: asStr(ra.color) || null,
      icon: asStr(ra.icon) || '💳',
      note: asStr(ra.note) || null,
      archived: asBool(ra.archived),
      created_at: asStr(ra.created_at) || nowIso,
      updated_at: asStr(ra.updated_at) || nowIso,
    });
  }

  const ensureAccount = (spec: {
    id: string;
    name: string;
    currency: string;
    type: string;
    initialBalance: number | null;
    icon: string;
    color: string;
    note: string;
  }): NormalizedImportAccount => {
    const curr = (spec.currency || 'USD').toUpperCase().slice(0, 3);
    if (spec.id && accById.has(spec.id)) {
      const existing = accById.get(spec.id)!;
      if (existing.currency === curr) {
        return existing;
      }
    }
    const baseName = spec.name || 'Imported Account';
    const nameCurrKey = `${baseName.toLowerCase()}|${curr}`;
    if (accByNameCurr.has(nameCurrKey)) {
      return accByNameCurr.get(nameCurrKey)!;
    }

    // Preserve single-currency-per-account invariant if same name appears in multiple currencies
    const prevCurrForName = usedNames.get(baseName.toLowerCase());
    const finalName =
      prevCurrForName && prevCurrForName !== curr ? `${baseName} (${curr})` : baseName;
    if (finalName !== baseName) {
      warnings.push(`Split multi-currency account "${baseName}" into "${finalName}".`);
    }

    const created: NormalizedImportAccount = {
      id: spec.id && !accById.has(spec.id) ? spec.id : opts.idGenerator(),
      name: finalName,
      type: asAccountType(spec.type),
      currency: curr,
      initial_balance: spec.initialBalance ?? 0,
      color: spec.color || null,
      icon: spec.icon || '💳',
      note: spec.note || null,
      archived: false,
      created_at: nowIso,
      updated_at: nowIso,
    };
    registerAccount(created);
    return created;
  };

  // -------------------------------------------------------------------------
  // Category registry (supports parent_category_name & category_path)
  // -------------------------------------------------------------------------
  const catById = new Map<string, NormalizedImportCategory>();
  const catByKey = new Map<string, NormalizedImportCategory>(); // kind|parentId|lowerName

  const registerCategory = (cat: NormalizedImportCategory) => {
    catById.set(cat.id, cat);
    catByKey.set(`${cat.kind}|${cat.parent_id || ''}|${cat.name.trim().toLowerCase()}`, cat);
  };

  if (opts.mode === 'merge') {
    const byIdRaw = new Map(opts.existingCategories.map((c) => [c.id, c]));
    for (const c of opts.existingCategories) {
      const kind: CategoryKind = isIncomeCategory(c, byIdRaw) ? 'income' : 'expense';
      registerCategory({
        id: c.id,
        name: c.name,
        parent_id: c.parent_id ?? null,
        icon: c.icon ?? '📦',
        color: c.color ?? null,
        kind,
        is_system: Boolean(c.is_system),
        archived: Boolean(c.archived),
        created_at: c.created_at || nowIso,
        updated_at: c.updated_at || nowIso,
      });
    }
  }

  for (const rc of rawCategories) {
    const name = asStr(rc.name);
    if (!name) continue;
    const id = asStr(rc.id) || opts.idGenerator();
    const kind: CategoryKind = asStr(rc.kind).toLowerCase() === 'income' ? 'income' : 'expense';
    registerCategory({
      id,
      name,
      parent_id: asStr(rc.parent_id) || null,
      icon: asStr(rc.icon) || '📦',
      color: asStr(rc.color) || null,
      kind,
      is_system: asBool(rc.is_system),
      archived: asBool(rc.archived),
      created_at: asStr(rc.created_at) || nowIso,
      updated_at: asStr(rc.updated_at) || nowIso,
    });
  }

  const ensureCategoryByName = (spec: {
    id?: string;
    name: string;
    parentId: string | null;
    kind: CategoryKind;
    icon?: string;
    color?: string;
  }): NormalizedImportCategory => {
    if (spec.id && catById.has(spec.id)) {
      return catById.get(spec.id)!;
    }
    const key = `${spec.kind}|${spec.parentId || ''}|${spec.name.trim().toLowerCase()}`;
    if (catByKey.has(key)) {
      return catByKey.get(key)!;
    }
    const created: NormalizedImportCategory = {
      id: spec.id && !catById.has(spec.id) ? spec.id : opts.idGenerator(),
      name: spec.name.trim(),
      parent_id: spec.parentId,
      icon: spec.icon || '📦',
      color: spec.color || null,
      kind: spec.kind,
      is_system: false,
      archived: false,
      created_at: nowIso,
      updated_at: nowIso,
    };
    registerCategory(created);
    return created;
  };

  // -------------------------------------------------------------------------
  // Parse & normalize transactions
  // -------------------------------------------------------------------------
  const transactions: NormalizedImportTransaction[] = [];
  const seenTxnIds = new Set<string>();
  let skippedRows = 0;

  for (let i = 0; i < rawTxns.length; i++) {
    const row = rawTxns[i];
    const txnType = asTxnType(asStr(row.type));
    const amountRaw = asNum(row.amount);
    const dateYmd = normalizeDateYmd(asStr(row.date));

    if (!txnType || amountRaw === null || amountRaw === 0 || !dateYmd) {
      skippedRows += 1;
      warnings.push(`Skipped row ${i + 1}: invalid type, amount, or date.`);
      continue;
    }

    const absAmount = Math.abs(amountRaw);
    const rowCurrency = (asStr(row.account_currency) || asStr(row.currency) || 'USD')
      .toUpperCase()
      .slice(0, 3);

    const account = ensureAccount({
      id: asStr(row.account_id),
      name: asStr(row.account_name) || 'Main Account',
      currency: rowCurrency,
      type: asStr(row.account_type),
      initialBalance: asNum(row.account_initial_balance),
      icon: asStr(row.account_icon),
      color: asStr(row.account_color),
      note: asStr(row.account_note),
    });

    let toAccountId: string | null = null;
    if (txnType === 'transfer') {
      const toName = asStr(row.to_account_name);
      const toId = asStr(row.to_account_id);
      if (toId || toName) {
        const toAcc = ensureAccount({
          id: toId,
          name: toName || 'Transfer Account',
          currency: asStr(row.to_account_currency) || account.currency,
          type: asStr(row.to_account_type),
          initialBalance: asNum(row.to_account_initial_balance),
          icon: '',
          color: '',
          note: '',
        });
        if (toAcc.id !== account.id && toAcc.currency === account.currency) {
          toAccountId = toAcc.id;
        } else {
          skippedRows += 1;
          warnings.push(`Skipped transfer row ${i + 1}: invalid or mismatched destination account.`);
          continue;
        }
      } else {
        skippedRows += 1;
        warnings.push(`Skipped transfer row ${i + 1}: missing destination account.`);
        continue;
      }
    }

    let categoryId: string | null = null;
    if (txnType !== 'transfer') {
      const catKind: CategoryKind =
        asStr(row.category_kind).toLowerCase() === 'income' || txnType === 'income'
          ? 'income'
          : 'expense';
      const rawCatId = asStr(row.category_id);
      const rawCatName = asStr(row.category_name);
      const rawParentId = asStr(row.parent_category_id);
      const rawParentName = asStr(row.parent_category_name);
      const rawPath = asStr(row.category_path);

      if (rawCatId && catById.has(rawCatId)) {
        categoryId = rawCatId;
      } else if (rawPath && rawPath.includes('>')) {
        const parts = rawPath
          .split('>')
          .map((p) => p.trim())
          .filter(Boolean);
        let parentId: string | null = null;
        for (let pIdx = 0; pIdx < parts.length; pIdx++) {
          const isLeaf = pIdx === parts.length - 1;
          const isImmediateParent = pIdx === parts.length - 2;
          const cat = ensureCategoryByName({
            id: isLeaf ? rawCatId : isImmediateParent ? rawParentId : undefined,
            name: parts[pIdx],
            parentId,
            kind: catKind,
            icon: isLeaf
              ? asStr(row.category_icon) || undefined
              : isImmediateParent
                ? asStr(row.parent_category_icon) || undefined
                : undefined,
            color: isLeaf
              ? asStr(row.category_color) || undefined
              : isImmediateParent
                ? asStr(row.parent_category_color) || undefined
                : undefined,
          });
          parentId = cat.id;
        }
        categoryId = parentId;
      } else if (rawCatName) {
        let parentId: string | null = null;
        if (rawParentName) {
          const parent = ensureCategoryByName({
            id: rawParentId || undefined,
            name: rawParentName,
            parentId: null,
            kind: catKind,
            icon: asStr(row.parent_category_icon) || undefined,
            color: asStr(row.parent_category_color) || undefined,
          });
          parentId = parent.id;
        } else if (rawParentId && catById.has(rawParentId)) {
          parentId = rawParentId;
        }
        const leaf = ensureCategoryByName({
          id: rawCatId || undefined,
          name: rawCatName,
          parentId,
          kind: catKind,
          icon: asStr(row.category_icon) || undefined,
          color: asStr(row.category_color) || undefined,
        });
        categoryId = leaf.id;
      }
    }

    const timeStr = normalizeTimeString(asStr(row.time) || '12:00:00');
    const tzRaw = asStr(row.timezone);
    const tzStr = tzRaw && isValidTimezoneOffset(tzRaw) ? tzRaw : defaultTz;
    const rawUnix = asNum(row.timestamp_unix);
    const timestampUnix =
      rawUnix !== null && rawUnix > 0
        ? Math.floor(rawUnix)
        : computeTimestampUnix(dateYmd, timeStr, tzStr);

    let txnId = asStr(row.id) || opts.idGenerator();
    if (seenTxnIds.has(txnId)) {
      txnId = opts.idGenerator();
    }
    seenTxnIds.add(txnId);

    const lat = asNum(row.latitude);
    const lon = asNum(row.longitude);

    const rawTxnCurrency = asStr(row.currency).toUpperCase().slice(0, 3);
    const txnCurrency =
      txnType === 'transfer' || !rawTxnCurrency ? account.currency : rawTxnCurrency;
    let exchangeRate = 1.0;
    let convertedAmount = absAmount;
    if (txnCurrency !== account.currency) {
      const rawRate = asNum(row.exchange_rate);
      const rawConverted = asNum(row.converted_amount);
      if (rawRate !== null && rawRate > 0 && rawConverted !== null && rawConverted > 0) {
        exchangeRate = Math.round(rawRate * 1_000_000) / 1_000_000;
        convertedAmount = Math.round(rawConverted * 100) / 100;
      } else if (rawConverted !== null && rawConverted > 0) {
        convertedAmount = Math.round(rawConverted * 100) / 100;
        exchangeRate = Math.round((convertedAmount / absAmount) * 1_000_000) / 1_000_000;
      } else if (rawRate !== null && rawRate > 0) {
        exchangeRate = Math.round(rawRate * 1_000_000) / 1_000_000;
        convertedAmount = Math.round(absAmount * exchangeRate * 100) / 100;
      }
    }

    transactions.push({
      id: txnId,
      type: txnType,
      amount: absAmount,
      currency: txnCurrency,
      exchange_rate: exchangeRate,
      converted_amount: convertedAmount,
      account_id: account.id,
      to_account_id: toAccountId,
      category_id: categoryId,
      date: dateYmd,
      time: timeStr,
      timezone: tzStr,
      timestamp_unix: timestampUnix,
      payee: asStr(row.payee) || null,
      note: asStr(row.note) || null,
      tags: parseTagsValue(row.tags),
      attachments: parseAttachmentsValue(row.attachments),
      location_name: asStr(row.location_name) || null,
      latitude: lat,
      longitude: lon,
      recurring_id: asStr(row.recurring_id) || null,
      created_at: asStr(row.created_at) || nowIso,
      updated_at: asStr(row.updated_at) || nowIso,
      is_deleted: asBool(row.is_deleted),
    });
  }

  // -------------------------------------------------------------------------
  // Parse & normalize recurring_transactions
  // -------------------------------------------------------------------------
  const recurring_transactions: ExportRecurringTransactionRecord[] = [];
  for (const r of rawRecurring) {
    const accountId = asStr(r.account_id);
    const txnType = asTxnType(asStr(r.type));
    const amount = asNum(r.amount);
    const freqRaw = asStr(r.frequency).toLowerCase() as RecurringFrequency;
    const anchorDate = normalizeDateYmd(asStr(r.anchor_date));
    const nextDueDate = normalizeDateYmd(asStr(r.next_due_date));
    if (
      !accountId ||
      !accById.has(accountId) ||
      !txnType ||
      amount === null ||
      amount <= 0 ||
      !VALID_FREQUENCIES.has(freqRaw) ||
      !anchorDate ||
      !nextDueDate
    ) {
      skippedRows += 1;
      continue;
    }
    const toAccRaw = asStr(r.to_account_id);
    const toAccountId = toAccRaw && accById.has(toAccRaw) ? toAccRaw : null;
    if (txnType === 'transfer' && !toAccountId) {
      skippedRows += 1;
      continue;
    }
    const catRaw = asStr(r.category_id);
    const categoryId = catRaw && catById.has(catRaw) ? catRaw : null;
    const id = asStr(r.id) || opts.idGenerator();
    recurring_transactions.push({
      id,
      series_id: asStr(r.series_id) || id,
      type: txnType,
      amount: Math.abs(amount),
      currency: (asStr(r.currency) || accById.get(accountId)!.currency).toUpperCase().slice(0, 3),
      account_id: accountId,
      to_account_id: toAccountId,
      category_id: categoryId,
      payee: asStr(r.payee) || null,
      note: asStr(r.note) || null,
      frequency: freqRaw,
      interval_count: Math.max(1, Math.floor(asNum(r.interval_count) ?? 1)),
      anchor_date: anchorDate,
      scheduled_time: asStr(r.scheduled_time) || null,
      timezone: asStr(r.timezone) || null,
      end_date: normalizeDateYmd(asStr(r.end_date)) || null,
      next_due_date: nextDueDate,
      next_override_date: normalizeDateYmd(asStr(r.next_override_date)) || null,
      auto_submit: asBool(r.auto_submit),
      active: r.active === undefined ? true : asBool(r.active),
      created_at: asStr(r.created_at) || nowIso,
      updated_at: asStr(r.updated_at) || nowIso,
    });
  }

  // -------------------------------------------------------------------------
  // Parse & normalize prediction_corrections
  // -------------------------------------------------------------------------
  const prediction_corrections: ExportPredictionCorrectionRecord[] = [];
  for (const p of rawPredictions) {
    const source = asStr(p.source) as PredictionCorrectionSource;
    const field = asStr(p.field) as PredictionCorrectionField;
    if (!VALID_PRED_SOURCES.has(source) || !VALID_PRED_FIELDS.has(field)) {
      skippedRows += 1;
      continue;
    }
    prediction_corrections.push({
      id: asStr(p.id) || opts.idGenerator(),
      source,
      field,
      predicted_value: p.predicted_value === undefined || p.predicted_value === null ? null : String(p.predicted_value),
      corrected_value: p.corrected_value === undefined || p.corrected_value === null ? null : String(p.corrected_value),
      context_json: p.context_json === undefined || p.context_json === null ? null : String(p.context_json),
      transaction_id: asStr(p.transaction_id) || null,
      sms_suggestion_id: asStr(p.sms_suggestion_id) || null,
      created_at: asStr(p.created_at) || nowIso,
    });
  }

  // -------------------------------------------------------------------------
  // Parse & normalize account_sms_bindings
  // -------------------------------------------------------------------------
  const account_sms_bindings: ExportAccountSmsBindingRecord[] = [];
  for (const b of rawSmsBindings) {
    const accountId = asStr(b.account_id);
    const threadId = asStr(b.thread_id);
    const senderAddress = asStr(b.sender_address);
    if (!accountId || !accById.has(accountId) || !threadId || !senderAddress) {
      skippedRows += 1;
      continue;
    }
    account_sms_bindings.push({
      account_id: accountId,
      thread_id: threadId,
      sender_address: senderAddress,
      min_date_ms: Math.floor(asNum(b.min_date_ms) ?? 0),
      last_sms_balance: asNum(b.last_sms_balance),
      last_sms_balance_currency: asStr(b.last_sms_balance_currency) || null,
      last_sms_balance_date_ms: asNum(b.last_sms_balance_date_ms),
      dismissed_balance_date_ms: asNum(b.dismissed_balance_date_ms),
      created_at: asStr(b.created_at) || nowIso,
      updated_at: asStr(b.updated_at) || nowIso,
    });
  }

  // -------------------------------------------------------------------------
  // Parse & normalize sms_suggestions
  // -------------------------------------------------------------------------
  const sms_suggestions: ExportSmsSuggestionRecord[] = [];
  for (const s of rawSmsSuggestions) {
    const accountId = asStr(s.account_id);
    const smsId = asStr(s.sms_id);
    const senderAddress = asStr(s.sender_address);
    const smsDateMs = asNum(s.sms_date_ms);
    const dateYmd = normalizeDateYmd(asStr(s.date));
    const txnType = asTxnType(asStr(s.type));
    const amount = asNum(s.amount);
    const statusRaw = (asStr(s.status) || 'pending') as SmsSuggestionStatus;
    if (
      !accountId ||
      !accById.has(accountId) ||
      !smsId ||
      !senderAddress ||
      smsDateMs === null ||
      !dateYmd ||
      !txnType ||
      amount === null
    ) {
      skippedRows += 1;
      continue;
    }
    sms_suggestions.push({
      id: asStr(s.id) || opts.idGenerator(),
      sms_id: smsId,
      account_id: accountId,
      sender_address: senderAddress,
      sms_date_ms: Math.floor(smsDateMs),
      date: dateYmd,
      time: normalizeTimeString(asStr(s.time) || '00:00:00'),
      type: txnType,
      amount: Math.abs(amount),
      currency: (asStr(s.currency) || accById.get(accountId)!.currency).toUpperCase().slice(0, 3),
      original_amount: asNum(s.original_amount),
      original_currency: asStr(s.original_currency) || null,
      merchant: asStr(s.merchant) || null,
      merchant_raw: asStr(s.merchant_raw) || null,
      category_id: asStr(s.category_id) || null,
      predicted_category_id: asStr(s.predicted_category_id) || null,
      remaining_balance: asNum(s.remaining_balance),
      balance_currency: asStr(s.balance_currency) || null,
      note: asStr(s.note) || null,
      raw_body: s.raw_body === undefined || s.raw_body === null ? '' : String(s.raw_body),
      rule_id: asStr(s.rule_id) || 'imported',
      status: VALID_SMS_STATUSES.has(statusRaw) ? statusRaw : 'pending',
      transaction_id: asStr(s.transaction_id) || null,
      duplicate_of_txn_id: asStr(s.duplicate_of_txn_id) || null,
      location_name: asStr(s.location_name) || null,
      latitude: asNum(s.latitude),
      longitude: asNum(s.longitude),
      created_at: asStr(s.created_at) || nowIso,
      updated_at: asStr(s.updated_at) || nowIso,
    });
  }

  // -------------------------------------------------------------------------
  // Parse & filter non-secret settings
  // -------------------------------------------------------------------------
  const settings: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawSettings)) {
    const key = k.trim();
    if (!key || isSecretMetaKey(key)) continue;
    if (v === null || v === undefined) continue;
    settings[key] = String(v);
  }

  // Topologically sort categories so parents are always inserted before children
  const allCats = Array.from(catById.values());
  const orderedCats: NormalizedImportCategory[] = [];
  const placedIds = new Set<string>();
  const visiting = new Set<string>();

  const placeCat = (cat: NormalizedImportCategory) => {
    if (placedIds.has(cat.id) || visiting.has(cat.id)) return;
    visiting.add(cat.id);
    if (cat.parent_id && catById.has(cat.parent_id)) {
      placeCat(catById.get(cat.parent_id)!);
    } else if (cat.parent_id && !catById.has(cat.parent_id)) {
      cat.parent_id = null;
    }
    visiting.delete(cat.id);
    placedIds.add(cat.id);
    orderedCats.push(cat);
  };
  for (const c of allCats) placeCat(c);

  return {
    format,
    accounts: Array.from(accById.values()),
    categories: orderedCats,
    transactions,
    recurring_transactions,
    hasRecurringTransactions,
    prediction_corrections,
    hasPredictionCorrections,
    account_sms_bindings,
    hasAccountSmsBindings,
    sms_suggestions,
    hasSmsSuggestions,
    settings,
    hasSettings,
    skippedRows,
    warnings,
  };
}
