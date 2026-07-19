/**
 * All money is handled as integer minor units (cents). No floats, ever.
 */
export function assertCents(value, name = 'amount') {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer amount of cents`);
  }
  return value;
}

/** "9.99" (provider decimal string) -> 999. Rejects anything malformed. */
export function decimalStringToCents(str) {
  if (typeof str !== 'string' || !/^\d+(\.\d{1,2})?$/.test(str)) {
    throw new Error(`Invalid decimal amount: ${String(str)}`);
  }
  const [whole, frac = ''] = str.split('.');
  return Number.parseInt(whole, 10) * 100 + Number.parseInt(frac.padEnd(2, '0') || '0', 10);
}

/** 999 -> "9.99" for provider APIs. */
export function centsToDecimalString(cents) {
  assertCents(cents);
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

/** 999 -> "$9.99" for display. */
export function formatUsd(cents, currency = 'USD') {
  assertCents(cents);
  const sym = currency === 'USD' ? '$' : `${currency} `;
  return `${sym}${centsToDecimalString(cents)}`;
}
