import {
  ExpenseApprovalStatus,
  ExpenseSource,
  PaymentMethod,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { ExpenseDTO, ExpenseRepository } from './expense.service';

export class PrismaExpenseRepository implements ExpenseRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(expenseId: string): Promise<ExpenseDTO | null> {
    return this.prisma.expense.findUnique({ where: { id: expenseId } });
  }

  async createBranchCashExpense(input: {
    branchId: string;
    responsibleId: string;
    cashAccountId: string;
    amount: Prisma.Decimal;
    category: string;
    paymentMethod: PaymentMethod;
    note?: string;
    expenseDate?: Date;
    receiptFileId?: string;
  }): Promise<ExpenseDTO> {
    return this.prisma.$transaction(async (tx) => {
      const expense = await tx.expense.create({
        data: {
          branchId: input.branchId,
          responsibleId: input.responsibleId,
          amount: input.amount,
          category: input.category,
          source: ExpenseSource.BRANCH_CASH,
          paymentMethod: input.paymentMethod,
          approvalStatus: ExpenseApprovalStatus.APPROVED,
          isPersonalDebt: false,
          note: input.note ?? null,
          expenseDate: input.expenseDate ?? new Date(),
          ...(input.receiptFileId
            ? {
                attachments: {
                  create: { fileId: input.receiptFileId },
                },
              }
            : {}),
        },
        include: { attachments: { select: { id: true, fileId: true } } },
      });

      await tx.cashTransaction.create({
        data: {
          branchId: input.branchId,
          cashAccountId: input.cashAccountId,
          createdById: input.responsibleId,
          type: 'EXPENSE_PAYMENT',
          source: 'EXPENSE',
          amount: input.amount,
          expenseId: expense.id,
          note: input.note ?? `Xarajat (${input.category})`,
          occurredAt: input.expenseDate ?? new Date(),
        },
      });

      return expense;
    });
  }

  async createCompanyOrPersonalExpense(input: {
    branchId: string;
    responsibleId: string;
    companyAccountId?: string | null;
    amount: Prisma.Decimal;
    category: string;
    source: ExpenseSource;
    paymentMethod: PaymentMethod;
    isPersonalDebt: boolean;
    approvalStatus: ExpenseApprovalStatus;
    note?: string;
    expenseDate?: Date;
    receiptFileId?: string;
  }): Promise<ExpenseDTO> {
    return this.prisma.expense.create({
      data: {
        branchId: input.branchId,
        responsibleId: input.responsibleId,
        companyAccountId: input.companyAccountId ?? null,
        amount: input.amount,
        category: input.category,
        source: input.source,
        paymentMethod: input.paymentMethod,
        approvalStatus: input.approvalStatus,
        isPersonalDebt: input.isPersonalDebt,
        note: input.note ?? null,
        expenseDate: input.expenseDate ?? new Date(),
        ...(input.receiptFileId
          ? {
              attachments: {
                create: { fileId: input.receiptFileId },
              },
            }
          : {}),
      },
      include: { attachments: { select: { id: true, fileId: true } } },
    });
  }

  async approveExpense(expenseId: string, approvedById: string): Promise<ExpenseDTO> {
    return this.prisma.expense.update({
      where: { id: expenseId },
      data: {
        approvalStatus: ExpenseApprovalStatus.APPROVED,
        approvedById,
      },
    });
  }

  async reimbursePersonalExpense(input: {
    expenseId: string;
    approvedById: string;
    fromCashAccountId: string;
    branchId: string;
    amount: Prisma.Decimal;
    note: string;
  }): Promise<ExpenseDTO> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.expense.update({
        where: { id: input.expenseId },
        data: {
          approvalStatus: ExpenseApprovalStatus.REIMBURSED,
          approvedById: input.approvedById,
          isPersonalDebt: false,
          reimbursedAt: new Date(),
        },
      });

      await tx.cashTransaction.create({
        data: {
          branchId: input.branchId,
          cashAccountId: input.fromCashAccountId,
          createdById: input.approvedById,
          type: 'EMPLOYEE_DEBT_REPAYMENT',
          source: 'PERSONAL_EXPENSE_REIMBURSEMENT',
          amount: input.amount,
          expenseId: input.expenseId,
          note: input.note,
        },
      });

      return updated;
    });
  }

  async listPersonalDebts(branchId: string, employeeId?: string): Promise<ExpenseDTO[]> {
    return this.prisma.expense.findMany({
      where: {
        branchId,
        isPersonalDebt: true,
        ...(employeeId ? { responsibleId: employeeId } : {}),
      },
      orderBy: { expenseDate: 'desc' },
    });
  }

  async listBranchExpenses(
    branchId: string,
    range?: { from?: Date; to?: Date }
  ): Promise<ExpenseDTO[]> {
    return this.prisma.expense.findMany({
      where: {
        branchId,
        ...(range?.from || range?.to
          ? {
              expenseDate: {
                ...(range.from ? { gte: range.from } : {}),
                ...(range.to ? { lte: range.to } : {}),
              },
            }
          : {}),
      },
      include: { attachments: { select: { id: true, fileId: true } } },
      orderBy: { expenseDate: 'desc' },
    });
  }

  async attachReceipt(expenseId: string, fileId: string): Promise<void> {
    await this.prisma.expenseAttachment.create({
      data: { expenseId, fileId },
    });
  }

  async cancelExpense(
    expenseId: string,
    actorId: string,
    reason: string
  ): Promise<ExpenseDTO> {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.expense.findUnique({ where: { id: expenseId } });
      if (!existing) {
        throw new Error('NOT_FOUND: Xarajat topilmadi.');
      }

      const updated = await tx.expense.update({
        where: { id: expenseId },
        data: {
          approvalStatus: ExpenseApprovalStatus.REJECTED,
          approvedById: actorId,
          isPersonalDebt: false,
          note: `${existing.note ? `${existing.note} | ` : ''}[BEKOR QILINDI: ${reason}]`,
        },
        include: { attachments: { select: { id: true, fileId: true } } },
      });

      const originalCashTx = await tx.cashTransaction.findFirst({
        where: { expenseId, type: 'EXPENSE_PAYMENT' },
      });
      if (originalCashTx) {
        await tx.cashTransaction.create({
          data: {
            branchId: originalCashTx.branchId,
            cashAccountId: originalCashTx.cashAccountId,
            createdById: actorId,
            type: 'CASH_INFLOW',
            source: 'REVERSAL',
            amount: originalCashTx.amount,
            expenseId: existing.id,
            note: `Xarajat bekor qilindi (${existing.category}): ${reason}`,
          },
        });
      }

      return updated;
    });
  }
}
