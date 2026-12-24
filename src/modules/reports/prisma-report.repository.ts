import { ParcelStatus, PrismaClient } from '@prisma/client';
import { PaymentDTO, ClickTransactionDTO } from '../payments/payment.service';
import { ExpenseDTO } from '../expenses/expense.service';
import { DailyClosingDTO } from '../../accounting/closing/daily-closing.service';
import { ReportRepository } from './report.service';

export class PrismaReportRepository implements ReportRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listPayments(branchId: string, from: Date, to: Date): Promise<PaymentDTO[]> {
    return this.prisma.payment.findMany({
      where: { branchId, paidAt: { gte: from, lte: to } },
    });
  }

  async listClickTransactions(
    branchId: string,
    from: Date,
    to: Date
  ): Promise<ClickTransactionDTO[]> {
    return this.prisma.clickTransaction.findMany({
      where: { branchId, occurredAt: { gte: from, lte: to } },
    });
  }

  async listExpenses(branchId: string, from: Date, to: Date): Promise<ExpenseDTO[]> {
    return this.prisma.expense.findMany({
      where: { branchId, expenseDate: { gte: from, lte: to } },
    });
  }

  async listDailyClosings(
    branchId: string,
    from: Date,
    to: Date
  ): Promise<DailyClosingDTO[]> {
    return this.prisma.dailyClosing.findMany({
      where: { branchId, closingDate: { gte: from, lte: to } },
    });
  }

  async getParcelCounts(branchId: string): Promise<{
    total: number;
    inBranchOrPending: number;
    delivered: number;
    returned: number;
  }> {
    const [total, delivered, returned] = await Promise.all([
      this.prisma.parcel.count({ where: { branchId } }),
      this.prisma.parcel.count({ where: { branchId, status: ParcelStatus.DELIVERED } }),
      this.prisma.parcel.count({
        where: {
          branchId,
          status: { in: [ParcelStatus.RETURNED, ParcelStatus.RETURNING] },
        },
      }),
    ]);

    return {
      total,
      delivered,
      returned,
      inBranchOrPending: total - delivered - returned,
    };
  }

  async getCustomerCounts(
    branchId: string,
    from: Date,
    to: Date
  ): Promise<{ totalCustomers: number; visitsInPeriod: number }> {
    const [totalCustomers, visitsInPeriod] = await Promise.all([
      this.prisma.customer.count({ where: { branchId } }),
      this.prisma.customerVisit.count({
        where: { branchId, visitDate: { gte: from, lte: to } },
      }),
    ]);
    return { totalCustomers, visitsInPeriod };
  }

  async listEmployees(branchId: string): Promise<Array<{ id: string; fullName: string }>> {
    return this.prisma.user.findMany({
      where: { branchId, isActive: true },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
    });
  }
}
