import { DailyClosingStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../types/bot';
import {
  calculateClosingDiscrepancy,
  calculateRevenueBreakdown,
} from '../calculations/cash-balance';
import { MoneyInput, ZERO, toDecimal } from '../calculations/money';
import { CashService } from '../../modules/cash/cash.service';
import { PaymentDTO } from '../../modules/payments/payment.service';

export interface DailyClosingDTO {
  id: string;
  branchId: string;
  cashAccountId: string;
  employeeId: string;
  reviewedById: string | null;
  closingDate: Date;
  openingBalance: Prisma.Decimal;
  cashRevenue: Prisma.Decimal;
  clickRevenue: Prisma.Decimal;
  cashInflows: Prisma.Decimal;
  cashExpenses: Prisma.Decimal;
  transfersOut: Prisma.Decimal;
  refundsOut: Prisma.Decimal;
  parcelCodTotal: Prisma.Decimal;
  serviceIncome: Prisma.Decimal;
  expectedBalance: Prisma.Decimal;
  actualBalance: Prisma.Decimal;
  shortageAmount: Prisma.Decimal;
  surplusAmount: Prisma.Decimal;
  employeeNote: string | null;
  adminNote: string | null;
  status: DailyClosingStatus;
  reviewedAt: Date | null;
}

export interface DailyClosingPreview {
  cashAccountId: string;
  closingDate: Date;
  openingBalance: Prisma.Decimal;
  cashRevenue: Prisma.Decimal;
  clickRevenue: Prisma.Decimal;
  cashInflows: Prisma.Decimal;
  cashExpenses: Prisma.Decimal;
  transfersOut: Prisma.Decimal;
  refundsOut: Prisma.Decimal;
  parcelCodTotal: Prisma.Decimal;
  serviceIncome: Prisma.Decimal;
  expectedBalance: Prisma.Decimal;
}

export interface DailyClosingRepository {
  findById(closingId: string): Promise<DailyClosingDTO | null>;
  findByAccountAndDate(cashAccountId: string, closingDate: Date): Promise<DailyClosingDTO | null>;
  listEmployeePaymentsForDate(
    branchId: string,
    employeeId: string,
    from: Date,
    to: Date
  ): Promise<PaymentDTO[]>;
  createClosing(data: {
    branchId: string;
    cashAccountId: string;
    employeeId: string;
    closingDate: Date;
    openingBalance: Prisma.Decimal;
    cashRevenue: Prisma.Decimal;
    clickRevenue: Prisma.Decimal;
    cashInflows: Prisma.Decimal;
    cashExpenses: Prisma.Decimal;
    transfersOut: Prisma.Decimal;
    refundsOut: Prisma.Decimal;
    parcelCodTotal: Prisma.Decimal;
    serviceIncome: Prisma.Decimal;
    expectedBalance: Prisma.Decimal;
    actualBalance: Prisma.Decimal;
    shortageAmount: Prisma.Decimal;
    surplusAmount: Prisma.Decimal;
    employeeNote?: string;
  }): Promise<DailyClosingDTO>;
  reviewClosing(input: {
    closingId: string;
    reviewedById: string;
    status: 'APPROVED' | 'REJECTED';
    adminNote?: string;
  }): Promise<DailyClosingDTO>;
  recordAdjustment(input: {
    closingId: string;
    branchId: string;
    cashAccountId: string;
    adminId: string;
    amount: Prisma.Decimal;
    reason: string;
  }): Promise<DailyClosingDTO>;
  listByBranchAndDate(branchId: string, closingDate: Date): Promise<DailyClosingDTO[]>;
}

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;

export function normalizeClosingDate(date: Date = new Date()): Date {
  const t = new Date(date.getTime() + TASHKENT_OFFSET_MS);
  return new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
}

export function getDayRange(date: Date = new Date()): { from: Date; to: Date } {
  const t = new Date(date.getTime() + TASHKENT_OFFSET_MS);
  const tashkentMidnightUtc = Date.UTC(
    t.getUTCFullYear(),
    t.getUTCMonth(),
    t.getUTCDate()
  );
  const from = new Date(tashkentMidnightUtc - TASHKENT_OFFSET_MS);
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000 - 1);
  return { from, to };
}

export class DailyClosingService {
  constructor(
    private readonly repo: DailyClosingRepository,
    private readonly cashService: CashService
  ) {}

  async previewClosing(
    actor: AuthUser,
    cashAccountId: string,
    date: Date = new Date()
  ): Promise<DailyClosingPreview> {
    const closingDate = normalizeClosingDate(date);
    const range = getDayRange(closingDate);

    const { account, balance } = await this.cashService.getAccountBalanceSummary(
      actor,
      cashAccountId,
      range
    );

    const ownerId = account.ownerId ?? actor.id;
    const payments = await this.repo.listEmployeePaymentsForDate(
      actor.branchId,
      ownerId,
      range.from,
      range.to
    );

    const breakdown = calculateRevenueBreakdown(payments);

    return {
      cashAccountId: account.id,
      closingDate,
      openingBalance: balance.openingBalance,
      cashRevenue: balance.cashRevenue,
      clickRevenue: breakdown.clickGross,
      cashInflows: balance.cashInflows.plus(balance.transfersIn),
      cashExpenses: balance.cashExpenses,
      transfersOut: balance.transfersOut,
      refundsOut: balance.refundsOut,
      parcelCodTotal: breakdown.parcelCodTotal,
      serviceIncome: breakdown.serviceIncomeTotal,
      expectedBalance: balance.expectedBalance,
    };
  }

  async submitClosing(
    actor: AuthUser,
    input: {
      cashAccountId: string;
      actualBalance: MoneyInput;
      employeeNote?: string;
      date?: Date;
    }
  ): Promise<DailyClosingDTO> {
    const closingDate = normalizeClosingDate(input.date);

    const existing = await this.repo.findByAccountAndDate(input.cashAccountId, closingDate);
    if (existing) {
      throw new Error('DUPLICATE: Ushbu kassa uchun bugungi kun yopilishi allaqachon yuborilgan.');
    }

    const preview = await this.previewClosing(actor, input.cashAccountId, closingDate);
    const discrepancy = calculateClosingDiscrepancy(preview.expectedBalance, input.actualBalance);
    const note = input.employeeNote?.trim() ?? '';

    if (discrepancy.hasDiscrepancy && !note) {
      throw new Error(
        'INVALID_INPUT: Kamomad yoki ortiqcha pul aniqlanganda izoh kiritish majburiy.'
      );
    }

    return this.repo.createClosing({
      branchId: actor.branchId,
      cashAccountId: preview.cashAccountId,
      employeeId: actor.id,
      closingDate,
      openingBalance: preview.openingBalance,
      cashRevenue: preview.cashRevenue,
      clickRevenue: preview.clickRevenue,
      cashInflows: preview.cashInflows,
      cashExpenses: preview.cashExpenses,
      transfersOut: preview.transfersOut,
      refundsOut: preview.refundsOut,
      parcelCodTotal: preview.parcelCodTotal,
      serviceIncome: preview.serviceIncome,
      expectedBalance: discrepancy.expectedBalance,
      actualBalance: discrepancy.actualBalance,
      shortageAmount: discrepancy.shortageAmount,
      surplusAmount: discrepancy.surplusAmount,
      employeeNote: note || undefined,
    });
  }

  async reviewClosing(
    actor: AuthUser,
    closingId: string,
    decision: 'APPROVED' | 'REJECTED',
    adminNote?: string
  ): Promise<DailyClosingDTO> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Kunlik yopilishni faqat administrator tasdiqlashi mumkin.');
    }

    const closing = await this.repo.findById(closingId);
    if (!closing || closing.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Kunlik yopilish topilmadi.');
    }

    return this.repo.reviewClosing({
      closingId,
      reviewedById: actor.id,
      status: decision,
      adminNote: adminNote?.trim(),
    });
  }

  async adjustClosing(
    actor: AuthUser,
    closingId: string,
    adjustmentAmount: MoneyInput,
    reason: string
  ): Promise<DailyClosingDTO> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Yopilgan hisobotga tuzatishni faqat administrator kirita oladi.');
    }

    const cleanReason = reason.trim();
    if (!cleanReason) {
      throw new Error('INVALID_INPUT: Tuzatish sababi kiritilishi shart.');
    }

    const amount = toDecimal(adjustmentAmount);
    if (amount.eq(ZERO)) {
      throw new Error('INVALID_AMOUNT: Tuzatish summasi 0 bo‘lishi mumkin emas.');
    }

    const closing = await this.repo.findById(closingId);
    if (!closing || closing.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Kunlik yopilish topilmadi.');
    }

    return this.repo.recordAdjustment({
      closingId,
      branchId: actor.branchId,
      cashAccountId: closing.cashAccountId,
      adminId: actor.id,
      amount,
      reason: cleanReason,
    });
  }
}
