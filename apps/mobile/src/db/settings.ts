import { getDatabase } from './sqlite';

export function getMetaValue(key: string): string | null {
  const db = getDatabase();
  const row = db.getFirstSync<{ value: string }>(
    'SELECT value FROM sync_meta WHERE key = ?;',
    [key]
  );
  return row ? row.value : null;
}

export function setMetaValue(key: string, value: string): void {
  const db = getDatabase();
  db.runSync('INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?);', [key, value]);
}

export function deleteMetaValue(key: string): void {
  const db = getDatabase();
  db.runSync('DELETE FROM sync_meta WHERE key = ?;', [key]);
}

export function getFirstAccountCurrency(): string | null {
  const db = getDatabase();
  const row = db.getFirstSync<{ currency: string }>(
    'SELECT currency FROM accounts ORDER BY created_at ASC LIMIT 1;'
  );
  return row?.currency ? row.currency.toUpperCase() : null;
}

export function getSavedBaseCurrency(): string | null {
  const raw = getMetaValue('base_currency');
  return raw ? raw.toUpperCase() : null;
}

export function getBaseCurrency(): string {
  return getSavedBaseCurrency() || getFirstAccountCurrency() || 'USD';
}

export function setBaseCurrency(currency: string): string {
  const code = currency.trim().toUpperCase();
  setMetaValue('base_currency', code);
  return code;
}

export function isLocationGuessEnabled(): boolean {
  const raw = getMetaValue('location_guess_enabled');
  if (raw === null) return true;
  return raw !== 'false' && raw !== '0';
}

export function setLocationGuessEnabled(enabled: boolean): boolean {
  setMetaValue('location_guess_enabled', enabled ? 'true' : 'false');
  return enabled;
}
