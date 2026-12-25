import type { Account, AccountType, Category, CategoryKind, TransactionType } from './types';
import { isIncomeCategory } from './category-tree';
import {
  computeTimestampUnix,
  getSystemTimezoneString,
  isValidTimezoneOffset,
  isValidYmd,
  normalizeTimeString,
} from '../utils/datetime';

export const EXPORT_SCHEMA_VERSION = 'finn-mobile-export-v1';

export const JOINED_CSV_COLUMNS = [
  'id',
  'date',
  'time',
  'timezone',
  'timestamp_unix',
  'type',
  'amount',
  'currency',
  'exchange_rate',
  'converted_amount',
  'account_id',
  'account_name',
  'account_type',
  'account_currency',
  'account_initial_balance',
  'account_icon',
  'account_color',
  'account_note',
  'to_account_id',
  'to_account_name',
  'to_account_type',
  'to_account_currency',
  'to_account_initial_balance',
  'category_id',
  'category_name',
  'category_kind',
  'category_icon',
  'category_color',
  'parent_category_id',
  'parent_category_name',
  'parent_category_icon',
  'parent_category_color',
  'category_path',
  'payee',
  'note',
  'tags',
  'location_name',
  'latitude',
  'longitude',
  'recurring_id',
  'recurring_frequency',
  'recurring_interval',
  'recurring_anchor_date',
  'created_at',
  'updated_at',
] as const;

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
  location_name: string | null;
  latitude: number | null;
  longitude: number | null;
  recurring_id: string | null;
  recurring_frequency: string | null;
  recurring_interval: number | null;
  recurring_anchor_date: string | null;
  created_at: string;
  updated_at: string;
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
  location_name: string | null;
  latitude: number | null;
  longitude: number | null;
  recurring_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface NormalizedImportPlan {
  format: 'csv' | 'json';
  accounts: NormalizedImportAccount[];
  categories: NormalizedImportCategory[];
  transactions: NormalizedImportTransaction[];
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

function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function serializeJoinedCsv(rows: JoinedExportTransactionRow[]): string {
  const lines: string[] = [JOINED_CSV_COLUMNS.join(',')];
  for (const r of rows) {
    const vals: Record<(typeof JOINED_CSV_COLUMNS)[number], unknown> = {
      id: r.id,
      date: r.date,
      time: r.time ?? '',
      timezone: r.timezone ?? '',
      timestamp_unix: r.timestamp_unix,
      type: r.type,
      amount: r.amount,
      currency: r.currency,
      exchange_rate: r.exchange_rate ?? 1,
      converted_amount: r.converted_amount ?? r.amount,
      account_id: r.account_id,
      account_name: r.account_name,
      account_type: r.account_type,
      account_currency: r.account_currency,
      account_initial_balance: r.account_initial_balance,
      account_icon: r.account_icon ?? '',
      account_color: r.account_color ?? '',
      account_note: r.account_note ?? '',
      to_account_id: r.to_account_id ?? '',
      to_account_name: r.to_account_name ?? '',
      to_account_type: r.to_account_type ?? '',
      to_account_currency: r.to_account_currency ?? '',
      to_account_initial_balance: r.to_account_initial_balance ?? '',
      category_id: r.category_id ?? '',
      category_name: r.category_name ?? '',
      category_kind: r.category_kind ?? '',
      category_icon: r.category_icon ?? '',
      category_color: r.category_color ?? '',
      parent_category_id: r.parent_category_id ?? '',
      parent_category_name: r.parent_category_name ?? '',
      parent_category_icon: r.parent_category_icon ?? '',
      parent_category_color: r.parent_category_color ?? '',
      category_path: r.category_path ?? '',
      payee: r.payee ?? '',
      note: r.note ?? '',
      tags: r.tags.length > 0 ? r.tags.join(';') : '',
      location_name: r.location_name ?? '',
      latitude: r.latitude ?? '',
      longitude: r.longitude ?? '',
      recurring_id: r.recurring_id ?? '',
      recurring_frequency: r.recurring_frequency ?? '',
      recurring_interval: r.recurring_interval ?? '',
      recurring_anchor_date: r.recurring_anchor_date ?? '',
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
    lines.push(JOINED_CSV_COLUMNS.map((col) => csvEscape(vals[col])).join(','));
  }
  return lines.join('\n') + '\n';
}

export function serializeExportJson(bundle: ExportBundleJson): string {
  return JSON.stringify(bundle, null, 2);
}

/**
 * RFC 4180 CSV parser supporting quoted fields, escaped `""`, embedded newlines,
 * CRLF/LF line endings, and optional UTF-8 BOM.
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

/**
 * Parses CSV or JSON import text and resolves a consistent, FK-safe plan of
 * accounts, categories (topologically ordered parents -> children), and transactions.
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

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    format = 'json';
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON file.');
    }
    if (Array.isArray(parsed)) {
      rawTxns = parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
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
    } else {
      throw new Error('Unsupported JSON structure. Expected an object or array of transactions.');
    }
  } else {
    format = 'csv';
    rawTxns = parseCsvTable(trimmed);
  }

  if (rawAccounts.length === 0 && rawCategories.length === 0 && rawTxns.length === 0) {
    throw new Error('No accounts, categories, or transactions found in the selected file.');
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
      archived: Boolean(ra.archived),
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
      is_system: Boolean(rc.is_system),
      archived: Boolean(rc.archived),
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
      location_name: asStr(row.location_name) || null,
      latitude: lat,
      longitude: lon,
      recurring_id: asStr(row.recurring_id) || null,
      created_at: asStr(row.created_at) || nowIso,
      updated_at: asStr(row.updated_at) || nowIso,
    });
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
    skippedRows,
    warnings,
  };
}
