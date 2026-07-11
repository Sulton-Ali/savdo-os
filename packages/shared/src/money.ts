/**
 * All UZS amounts in SavdoOS are bigint tiyin (1 UZS = 100 tiyin).
 * Formatting to UZS happens ONLY at the UI edge via formatUZS.
 * A float anywhere in a money path is an automatic PR rejection (AI-AGENT-SDLC §4).
 */

export type Tiyin = bigint;

export const TIYIN_PER_UZS = 100n;

export function uzsToTiyin(uzs: number | string): Tiyin {
  const str = typeof uzs === "number" ? uzs.toString() : uzs.trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(str)) {
    throw new MoneyError(`Invalid UZS amount: ${str}`);
  }
  const [whole = "0", frac = ""] = str.replace("-", "").split(".");
  const sign = str.startsWith("-") ? -1n : 1n;
  const tiyin = BigInt(whole) * TIYIN_PER_UZS + BigInt(frac.padEnd(2, "0"));
  return sign * tiyin;
}

export function tiyinToUzsString(tiyin: Tiyin): string {
  const sign = tiyin < 0n ? "-" : "";
  const abs = tiyin < 0n ? -tiyin : tiyin;
  const whole = abs / TIYIN_PER_UZS;
  const frac = abs % TIYIN_PER_UZS;
  if (frac === 0n) return `${sign}${whole}`;
  return `${sign}${whole}.${frac.toString().padStart(2, "0")}`;
}

/** UI display, e.g. "1 250 000 UZS". Tiyin fraction shown only when non-zero. */
export function formatUZS(tiyin: Tiyin): string {
  const uzs = tiyinToUzsString(tiyin);
  const [whole = "0", frac] = uzs.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return frac ? `${grouped}.${frac} UZS` : `${grouped} UZS`;
}

/** Customer-facing Uzbek display, e.g. "1 250 000 so'm". Tiyin fraction only when non-zero. */
export function formatSom(tiyin: Tiyin): string {
  const uzs = tiyinToUzsString(tiyin);
  const [whole = "0", frac] = uzs.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return frac ? `${grouped}.${frac} so'm` : `${grouped} so'm`;
}

export function multiplyQty(unitPrice: Tiyin, quantity: number): Tiyin {
  if (!Number.isInteger(quantity) || quantity < 0) {
    throw new MoneyError(`Invalid quantity: ${quantity}`);
  }
  return unitPrice * BigInt(quantity);
}

export function sumTiyin(amounts: Iterable<Tiyin>): Tiyin {
  let total = 0n;
  for (const a of amounts) total += a;
  return total;
}

/** Strict parse of amounts arriving from providers/DB as string|number|bigint. */
export function toTiyin(value: bigint | number | string): Tiyin {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new MoneyError(`Non-integer tiyin amount: ${value}`);
    return BigInt(value);
  }
  if (!/^-?\d+$/.test(value)) throw new MoneyError(`Non-integer tiyin amount: ${value}`);
  return BigInt(value);
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}
