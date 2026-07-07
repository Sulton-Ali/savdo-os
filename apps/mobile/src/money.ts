/**
 * Display-only money helpers. The API transports tiyin as integer strings;
 * the phone never does money arithmetic (server is authoritative).
 */

/** "125000000" tiyin → "1 250 000 UZS" */
export function formatTiyin(tiyin: string): string {
  const negative = tiyin.startsWith("-");
  const digits = negative ? tiyin.slice(1) : tiyin;
  const padded = digits.padStart(3, "0");
  const whole = padded.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const frac = padded.slice(-2);
  const amount = frac === "00" ? whole : `${whole}.${frac}`;
  return `${negative ? "-" : ""}${amount} UZS`;
}

/** UZS text input ("350000") → tiyin string ("35000000"); null if invalid */
export function uzsInputToTiyin(input: string): string | null {
  const trimmed = input.trim().replace(/\s/g, "");
  if (!/^\d+$/.test(trimmed)) return null;
  return `${trimmed}00`;
}
