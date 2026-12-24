import { Prisma } from '@prisma/client';

export type Money = Prisma.Decimal;
export type MoneyInput = Prisma.Decimal | number | string;

export const ZERO = new Prisma.Decimal(0);

export function toDecimal(value: MoneyInput): Money {
  if (value instanceof Prisma.Decimal) {
    return value;
  }
  const str = typeof value === 'number' ? value.toString() : value.trim();
  if (!str || Number.isNaN(Number(str))) {
    throw new Error(`INVALID_AMOUNT: Noto‘g‘ri pul qiymati: "${value}"`);
  }
  return new Prisma.Decimal(str);
}

export function assertPositiveAmount(value: MoneyInput, label = 'Summa'): Money {
  const dec = toDecimal(value);
  if (dec.lte(ZERO)) {
    throw new Error(`INVALID_AMOUNT: ${label} 0 dan katta bo‘lishi kerak.`);
  }
  return dec;
}

export function assertNonNegativeAmount(value: MoneyInput, label = 'Summa'): Money {
  const dec = toDecimal(value);
  if (dec.lt(ZERO)) {
    throw new Error(`INVALID_AMOUNT: ${label} manfiy bo‘lishi mumkin emas.`);
  }
  return dec;
}

export function sumDecimals(values: readonly MoneyInput[]): Money {
  return values.reduce<Money>((acc, v) => acc.plus(toDecimal(v)), ZERO);
}

/**
 * Agar xodim qisqa summa yozsa (masalan "25" -> "25000", "150" -> "150000"),
 * avtomatik mingga ko'paytirib to'ldiradi. "0" o'zgarishsiz qoladi.
 */
export function expandShortSum(raw: string): string {
  const cleaned = raw.replace(/[,_\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    return cleaned;
  }
  if (cleaned.includes('.')) {
    return cleaned;
  }
  const num = Number(cleaned);
  if (num > 0 && num < 1000) {
    return String(num * 1000);
  }
  return cleaned;
}

export function formatUzs(value: MoneyInput): string {
  const dec = toDecimal(value);
  const fixed = dec.toFixed(2);
  const [intPart = '0', decPart = '00'] = fixed.split('.');
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return decPart === '00' ? `${formattedInt} so‘m` : `${formattedInt}.${decPart} so‘m`;
}
