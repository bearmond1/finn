/**
 * Rounds a number to 2 decimal places (currency cents precision).
 */
export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Formats a numeric balance/amount with a space between every 3 integer digits.
 * Example: 1234567.89 -> "1 234 567.89", -12500 -> "-12 500.00"
 */
export function formatMoney(amount: number, decimals = 2): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const absFixed = Math.abs(safe).toFixed(decimals);
  const negative = safe < 0 && Number(absFixed) !== 0;
  const [intPart, fracPart] = absFixed.split('.');
  const spacedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const formatted = fracPart !== undefined ? `${spacedInt}.${fracPart}` : spacedInt;
  return negative ? `-${formatted}` : formatted;
}

/**
 * Returns true if an input string is a prefilled zero value ("0", "00", "0.00", "0,00")
 * that should be cleared when the field receives focus.
 */
export function isPrefilledZero(value: string): boolean {
  return /^0+(?:[.,]0+)?$/.test(value.trim());
}
