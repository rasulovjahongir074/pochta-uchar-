import { Prisma } from '@prisma/client';
import { Money, MoneyInput, ZERO, assertNonNegativeAmount, toDecimal } from './money';

export interface CashBalanceInputs {
  openingBalance: MoneyInput;
  cashRevenue: MoneyInput;
  cashInflows: MoneyInput;
  transfersIn: MoneyInput;
  cashExpenses: MoneyInput;
  refundsOut: MoneyInput;
  transfersOut: MoneyInput;
  corrections?: MoneyInput;
}

export interface CashBalanceResult {
  openingBalance: Money;
  cashRevenue: Money;
  cashInflows: Money;
  transfersIn: Money;
  cashExpenses: Money;
  refundsOut: Money;
  transfersOut: Money;
  corrections: Money;
  expectedBalance: Money;
}

/**
 * Kutilayotgan qoldiq =
 *   Boshlang‘ich qoldiq
 *   + Naqd tushum
 *   + Kirimlar (+ kiruvchi o‘tkazmalar)
 *   - Naqd xarajatlar
 *   - Qaytarilgan pullar
 *   - Kassadan o‘tkazilgan pul
 *   (+/- Administrator tuzatishlari)
 */
export function calculateExpectedCashBalance(input: CashBalanceInputs): CashBalanceResult {
  const openingBalance = toDecimal(input.openingBalance);
  const cashRevenue = toDecimal(input.cashRevenue);
  const cashInflows = toDecimal(input.cashInflows);
  const transfersIn = toDecimal(input.transfersIn);
  const cashExpenses = toDecimal(input.cashExpenses);
  const refundsOut = toDecimal(input.refundsOut);
  const transfersOut = toDecimal(input.transfersOut);
  const corrections = toDecimal(input.corrections ?? ZERO);

  const expectedBalance = openingBalance
    .plus(cashRevenue)
    .plus(cashInflows)
    .plus(transfersIn)
    .minus(cashExpenses)
    .minus(refundsOut)
    .minus(transfersOut)
    .plus(corrections);

  return {
    openingBalance,
    cashRevenue,
    cashInflows,
    transfersIn,
    cashExpenses,
    refundsOut,
    transfersOut,
    corrections,
    expectedBalance,
  };
}

export interface DiscrepancyResult {
  expectedBalance: Money;
  actualBalance: Money;
  shortageAmount: Money;
  surplusAmount: Money;
  hasDiscrepancy: boolean;
}

/**
 * Kamomad = Kutilayotgan qoldiq - Amaldagi qoldiq (agar > 0)
 * Ortiqcha pul = Amaldagi qoldiq - Kutilayotgan qoldiq (agar > 0)
 */
export function calculateClosingDiscrepancy(
  expectedInput: MoneyInput,
  actualInput: MoneyInput
): DiscrepancyResult {
  const expectedBalance = toDecimal(expectedInput);
  const actualBalance = assertNonNegativeAmount(actualInput, 'Amaldagi qoldiq');

  const diff = expectedBalance.minus(actualBalance);

  if (diff.gt(ZERO)) {
    return {
      expectedBalance,
      actualBalance,
      shortageAmount: diff,
      surplusAmount: ZERO,
      hasDiscrepancy: true,
    };
  }

  if (diff.lt(ZERO)) {
    return {
      expectedBalance,
      actualBalance,
      shortageAmount: ZERO,
      surplusAmount: diff.abs(),
      hasDiscrepancy: true,
    };
  }

  return {
    expectedBalance,
    actualBalance,
    shortageAmount: ZERO,
    surplusAmount: ZERO,
    hasDiscrepancy: false,
  };
}

export interface PaymentSummaryItem {
  amount: MoneyInput;
  method: 'CASH' | 'CLICK';
  category:
    | 'PARCEL_COD'
    | 'DELIVERY_FEE'
    | 'SERVICE_FEE'
    | 'COMMISSION'
    | 'OTHER_SERVICE_INCOME';
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'REFUNDED' | 'PARTIALLY_REFUNDED';
}

export interface RevenueBreakdown {
  cashGross: Money;
  clickGross: Money;
  parcelCodTotal: Money;
  serviceIncomeTotal: Money;
  deliveryFeeTotal: Money;
  serviceFeeTotal: Money;
  commissionTotal: Money;
  otherServiceIncomeTotal: Money;
}

const SERVICE_INCOME_CATEGORIES = new Set([
  'DELIVERY_FEE',
  'SERVICE_FEE',
  'COMMISSION',
  'OTHER_SERVICE_INCOME',
]);

/**
 * Posilka uchun undirilgan pul (PARCEL_COD) hech qachon filial xizmat daromadiga qo‘shilmaydi.
 */
export function calculateRevenueBreakdown(payments: readonly PaymentSummaryItem[]): RevenueBreakdown {
  let cashGross = ZERO;
  let clickGross = ZERO;
  let parcelCodTotal = ZERO;
  let serviceIncomeTotal = ZERO;
  let deliveryFeeTotal = ZERO;
  let serviceFeeTotal = ZERO;
  let commissionTotal = ZERO;
  let otherServiceIncomeTotal = ZERO;

  for (const p of payments) {
    if (p.status === 'CANCELLED' || p.status === 'REFUNDED') continue;
    const amt = toDecimal(p.amount);

    if (p.method === 'CASH') {
      cashGross = cashGross.plus(amt);
    } else if (p.method === 'CLICK') {
      clickGross = clickGross.plus(amt);
    }

    if (p.category === 'PARCEL_COD') {
      parcelCodTotal = parcelCodTotal.plus(amt);
    } else if (SERVICE_INCOME_CATEGORIES.has(p.category)) {
      serviceIncomeTotal = serviceIncomeTotal.plus(amt);
      if (p.category === 'DELIVERY_FEE') deliveryFeeTotal = deliveryFeeTotal.plus(amt);
      if (p.category === 'SERVICE_FEE') serviceFeeTotal = serviceFeeTotal.plus(amt);
      if (p.category === 'COMMISSION') commissionTotal = commissionTotal.plus(amt);
      if (p.category === 'OTHER_SERVICE_INCOME') {
        otherServiceIncomeTotal = otherServiceIncomeTotal.plus(amt);
      }
    }
  }

  return {
    cashGross,
    clickGross,
    parcelCodTotal,
    serviceIncomeTotal,
    deliveryFeeTotal,
    serviceFeeTotal,
    commissionTotal,
    otherServiceIncomeTotal,
  };
}

export function isServiceIncomeCategory(category: Prisma.Decimal | string): boolean {
  return typeof category === 'string' && SERVICE_INCOME_CATEGORIES.has(category);
}
