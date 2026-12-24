import { DailyClosingStatus, Prisma, PrismaClient } from '@prisma/client';
import { PaymentDTO } from '../../modules/payments/payment.service';
import {
  DailyClosingDTO,
  DailyClosingRepository,
} from './daily-closing.service';

export class PrismaDailyClosingRepository implements DailyClosingRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(closingId: string): Promise<DailyClosingDTO | null> {
    return this.prisma.dailyClosing.findUnique({ where: { id: closingId } });
  }

  async findByAccountAndDate(
    cashAccountId: string,
    closingDate: Date
  ): Promise<DailyClosingDTO | null> {
    return this.prisma.dailyClosing.findUnique({
      where: {
        cashAccountId_closingDate: {
          cashAccountId,
          closingDate,
        },
      },
    });
  }

  async listEmployeePaymentsForDate(
    branchId: string,
    employeeId: string,
    from: Date,
    to: Date
  ): Promise<PaymentDTO[]> {
    return this.prisma.payment.findMany({
      where: {
        branchId,
        receivedById: employeeId,
        paidAt: { gte: from, lte: to },
      },
    });
  }

  async createClosing(data: {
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
  }): Promise<DailyClosingDTO> {
    return this.prisma.dailyClosing.create({
      data: {
        branchId: data.branchId,
        cashAccountId: data.cashAccountId,
        employeeId: data.employeeId,
        closingDate: data.closingDate,
        openingBalance: data.openingBalance,
        cashRevenue: data.cashRevenue,
        clickRevenue: data.clickRevenue,
        cashInflows: data.cashInflows,
        cashExpenses: data.cashExpenses,
        transfersOut: data.transfersOut,
        refundsOut: data.refundsOut,
        parcelCodTotal: data.parcelCodTotal,
        serviceIncome: data.serviceIncome,
        expectedBalance: data.expectedBalance,
        actualBalance: data.actualBalance,
        shortageAmount: data.shortageAmount,
        surplusAmount: data.surplusAmount,
        employeeNote: data.employeeNote ?? null,
        status: DailyClosingStatus.SUBMITTED,
      },
    });
  }

  async reviewClosing(input: {
    closingId: string;
    reviewedById: string;
    status: 'APPROVED' | 'REJECTED';
    adminNote?: string;
  }): Promise<DailyClosingDTO> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.dailyClosing.update({
        where: { id: input.closingId },
        data: {
          status: input.status,
          reviewedById: input.reviewedById,
          reviewedAt: new Date(),
          adminNote: input.adminNote ?? null,
        },
      });

      await tx.auditLog.create({
        data: {
          branchId: updated.branchId,
          userId: input.reviewedById,
          action: `DAILY_CLOSING_${input.status}`,
          entityType: 'DailyClosing',
          entityId: updated.id,
          details: { adminNote: input.adminNote ?? null },
        },
      });

      return updated;
    });
  }

  async recordAdjustment(input: {
    closingId: string;
    branchId: string;
    cashAccountId: string;
    adminId: string;
    amount: Prisma.Decimal;
    reason: string;
  }): Promise<DailyClosingDTO> {
    return this.prisma.$transaction(async (tx) => {
      await tx.cashTransaction.create({
        data: {
          branchId: input.branchId,
          cashAccountId: input.cashAccountId,
          createdById: input.adminId,
          type: 'CORRECTION',
          source: 'ADMIN_CLOSING_ADJUSTMENT',
          amount: input.amount,
          note: input.reason,
        },
      });

      await tx.dailyClosingItem.create({
        data: {
          dailyClosingId: input.closingId,
          category: 'ADMIN_ADJUSTMENT',
          description: input.reason,
          amount: input.amount,
        },
      });

      const updated = await tx.dailyClosing.update({
        where: { id: input.closingId },
        data: {
          status: DailyClosingStatus.ADJUSTED,
          reviewedById: input.adminId,
          reviewedAt: new Date(),
          adminNote: input.reason,
        },
      });

      await tx.auditLog.create({
        data: {
          branchId: input.branchId,
          userId: input.adminId,
          action: 'DAILY_CLOSING_ADJUSTED',
          entityType: 'DailyClosing',
          entityId: input.closingId,
          details: { amount: input.amount.toFixed(2), reason: input.reason },
        },
      });

      return updated;
    });
  }

  async listByBranchAndDate(branchId: string, closingDate: Date): Promise<DailyClosingDTO[]> {
    return this.prisma.dailyClosing.findMany({
      where: { branchId, closingDate },
      orderBy: { createdAt: 'desc' },
    });
  }
}
