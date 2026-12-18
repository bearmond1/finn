export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function parseYMD(ymd: string): { year: number; month: number; day: number } {
  const [y, m, d] = ymd.split('-').map(Number);
  return { year: y, month: m, day: d };
}

export function formatYMD(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/**
 * Validates that a string is a real YYYY-MM-DD calendar date (rejects e.g. 2026-02-31).
 */
export function isValidYmd(ymd: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

export function isValidTimezoneOffset(tz: string): boolean {
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(tz.trim());
  if (!match) return false;
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  return hours <= 14 && minutes <= 59;
}

export function addCalendarDays(ymd: string, deltaDays: number): string {
  const { year, month, day } = parseYMD(ymd);
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatYMD(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function getSystemTimezoneString(): string {
  const offsetMinutes = -new Date().getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const hours = Math.floor(Math.abs(offsetMinutes) / 60);
  const minutes = Math.abs(offsetMinutes) % 60;
  return `${sign}${pad2(hours)}:${pad2(minutes)}`;
}

export function getCurrentDateString(date: Date = new Date()): string {
  return formatYMD(date.getFullYear(), date.getMonth() + 1, date.getDate());
}

export function getCurrentTimeString(date: Date = new Date()): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

export function formatLocalDateAndTime(ms: number): { date: string; time: string } {
  const d = new Date(ms);
  return {
    date: getCurrentDateString(d),
    time: getCurrentTimeString(d),
  };
}

/**
 * Normalizes HH:MM or HH:MM:SS into strict HH:MM:SS. Falls back to 00:00:00 if missing.
 */
export function normalizeTimeString(timeStr?: string | null): string {
  if (!timeStr) return '00:00:00';
  const trimmed = timeStr.trim();
  const full = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(trimmed);
  if (full) {
    const h = Math.max(0, Math.min(23, Number(full[1])));
    const m = Math.max(0, Math.min(59, Number(full[2])));
    const s = Math.max(0, Math.min(59, Number(full[3])));
    return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
  }
  const hm = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (hm) {
    const h = Math.max(0, Math.min(23, Number(hm[1])));
    const m = Math.max(0, Math.min(59, Number(hm[2])));
    return `${pad2(h)}:${pad2(m)}:00`;
  }
  return '00:00:00';
}

/**
 * Computes Unix epoch seconds from YYYY-MM-DD, HH:MM[:SS], and ±HH:MM timezone.
 */
export function computeTimestampUnix(
  dateStr: string,
  timeStr?: string | null,
  tzStr?: string | null
): number {
  const trimmed = dateStr.trim();
  if (!isValidYmd(trimmed)) {
    return Math.floor(Date.now() / 1000);
  }
  const { year, month, day } = parseYMD(trimmed);

  const normalizedTime = normalizeTimeString(timeStr);
  const timeMatch = /^(\d{2}):(\d{2}):(\d{2})$/.exec(normalizedTime);
  const hour = timeMatch ? Number(timeMatch[1]) : 0;
  const minute = timeMatch ? Number(timeMatch[2]) : 0;
  const second = timeMatch ? Number(timeMatch[3]) : 0;

  const tz =
    tzStr && isValidTimezoneOffset(tzStr)
      ? tzStr.trim()
      : getSystemTimezoneString();
  const tzSign = tz[0] === '-' ? -1 : 1;
  const tzHours = Number(tz.slice(1, 3));
  const tzMinutes = Number(tz.slice(4, 6));
  const offsetSeconds = tzSign * (tzHours * 3600 + tzMinutes * 60);

  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  return Math.floor(utcMs / 1000) - offsetSeconds;
}
