/**
 * Arithmétique monétaire à précision fixe.
 * Tous les montants sont manipulés en centimes (BigInt) : aucun calcul en virgule flottante.
 */
export type Cents = bigint;

export const CURRENCIES = ['USD', 'CDF', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number] | string;

export const CURRENCY_LABELS: Record<string, string> = {
  USD: 'Dollar américain',
  CDF: 'Franc congolais',
  EUR: 'Euro',
};

/** Convertit "1 234,56" / "1234.56" / 1234.56 / "-12" en centimes. Lève une erreur si invalide. */
export function toCents(value: string | number | bigint | null | undefined): Cents {
  if (value === null || value === undefined || value === '') return 0n;
  if (typeof value === 'bigint') return value * 100n;
  let s = typeof value === 'number' ? value.toFixed(2) : String(value);
  s = s.replace(/[\s  ]/g, '');
  // Virgule décimale française ; points de milliers éventuels
  if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes(',')) s = s.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`Montant invalide : « ${value} »`);
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  const [intPart, decRaw = ''] = s.split('.');
  if (decRaw.length > 2 && /[1-9]/.test(decRaw.slice(2))) {
    throw new Error(`Montant invalide (plus de 2 décimales) : « ${value} »`);
  }
  const dec = (decRaw + '00').slice(0, 2);
  const c = BigInt(intPart) * 100n + BigInt(dec);
  return neg ? -c : c;
}

/** Centimes -> chaîne décimale "1234.56" (format base de données). */
export function fromCents(c: Cents): string {
  const neg = c < 0n;
  const a = neg ? -c : c;
  const s = `${a / 100n}.${(a % 100n).toString().padStart(2, '0')}`;
  return neg ? `-${s}` : s;
}

/** Centimes -> nombre (uniquement pour l'affichage graphique, jamais pour un calcul). */
export function centsToNumber(c: Cents): number {
  return Number(fromCents(c));
}

function groupThousands(intStr: string): string {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Format français : 356 000,00 USD (espaces normaux, compatibles PDF). */
export function formatMoney(c: Cents | string | number, currency?: string, opts: { decimals?: boolean; sign?: boolean } = {}): string {
  const cents = typeof c === 'bigint' ? c : toCents(c as string | number);
  const neg = cents < 0n;
  const a = neg ? -cents : cents;
  const intStr = groupThousands((a / 100n).toString());
  const dec = (a % 100n).toString().padStart(2, '0');
  const showDec = opts.decimals ?? true;
  const body = showDec ? `${intStr},${dec}` : intStr;
  const sign = neg ? '-' : opts.sign && cents > 0n ? '+' : '';
  return `${sign}${body}${currency ? ' ' + currency : ''}`;
}

export function sum(list: Cents[]): Cents {
  return list.reduce((a, b) => a + b, 0n);
}

export function abs(c: Cents): Cents {
  return c < 0n ? -c : c;
}

/**
 * Multiplie un montant (centimes) par un taux décimal (chaîne, 8 décimales max),
 * arrondi au centime le plus proche (arrondi bancaire demi-pair).
 */
export function convert(c: Cents, rate: string | number): Cents {
  const r = String(rate).replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(r)) throw new Error(`Taux de change invalide : « ${rate} »`);
  const [ip, dp = ''] = r.split('.');
  const scale = 10n ** BigInt(dp.length);
  const rateInt = BigInt(ip + dp);
  const num = c * rateInt;
  const q = num / scale;
  const rem = num % scale;
  const twice = (rem < 0n ? -rem : rem) * 2n;
  if (twice > scale || (twice === scale && q % 2n !== 0n)) return num < 0n ? q - 1n : q + 1n;
  return q;
}

/** Divise un montant par un taux décimal (conversion inverse), arrondi au centime (demi-pair). */
export function divide(c: Cents, rate: string | number): Cents {
  const r = String(rate).replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(r) || Number(r) === 0) throw new Error(`Taux de change invalide : « ${rate} »`);
  const [ip, dp = ''] = r.split('.');
  const rateInt = BigInt(ip + dp);
  const num = c * 10n ** BigInt(dp.length);
  const q = num / rateInt;
  const rem = num % rateInt;
  const twice = (rem < 0n ? -rem : rem) * 2n;
  if (twice > rateInt || (twice === rateInt && q % 2n !== 0n)) return num < 0n ? q - 1n : q + 1n;
  return q;
}
