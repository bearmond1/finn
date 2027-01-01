import {
  DEFAULT_WIDGET_PERIOD,
  sanitizeWidgetPeriod,
  type WidgetPeriodConfig,
  type WidgetVisibilityConfig,
} from './analytics-math';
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

export function getNetWorthPeriod(): WidgetPeriodConfig {
  const raw = getMetaValue('widget_networth_period');
  return raw ? sanitizeWidgetPeriod(raw) : DEFAULT_WIDGET_PERIOD;
}

export function setNetWorthPeriod(config: WidgetPeriodConfig): WidgetPeriodConfig {
  const safe = sanitizeWidgetPeriod(config);
  setMetaValue('widget_networth_period', JSON.stringify(safe));
  return safe;
}

export function getPieChartPeriod(): WidgetPeriodConfig {
  const raw = getMetaValue('widget_pie_period');
  return raw ? sanitizeWidgetPeriod(raw) : DEFAULT_WIDGET_PERIOD;
}

export function setPieChartPeriod(config: WidgetPeriodConfig): WidgetPeriodConfig {
  const safe = sanitizeWidgetPeriod(config);
  setMetaValue('widget_pie_period', JSON.stringify(safe));
  return safe;
}

export function getTrendWidgetPeriod(): WidgetPeriodConfig {
  const raw = getMetaValue('widget_trend_period');
  return raw ? sanitizeWidgetPeriod(raw) : DEFAULT_WIDGET_PERIOD;
}

export function setTrendWidgetPeriod(config: WidgetPeriodConfig): WidgetPeriodConfig {
  const safe = sanitizeWidgetPeriod(config);
  setMetaValue('widget_trend_period', JSON.stringify(safe));
  return safe;
}

export function getWidgetVisibility(): WidgetVisibilityConfig {
  const nwRaw = getMetaValue('widget_show_networth');
  const pieRaw = getMetaValue('widget_show_pie');
  const trendRaw = getMetaValue('widget_show_trend');
  return {
    showNetWorthChart: nwRaw === null ? true : nwRaw !== 'false' && nwRaw !== '0',
    showPieChart: pieRaw === null ? true : pieRaw !== 'false' && pieRaw !== '0',
    showTrend: trendRaw === null ? true : trendRaw !== 'false' && trendRaw !== '0',
  };
}

export function setWidgetVisibility(config: WidgetVisibilityConfig): WidgetVisibilityConfig {
  setMetaValue('widget_show_networth', config.showNetWorthChart !== false ? 'true' : 'false');
  setMetaValue('widget_show_pie', config.showPieChart ? 'true' : 'false');
  setMetaValue('widget_show_trend', config.showTrend ? 'true' : 'false');
  return config;
}
