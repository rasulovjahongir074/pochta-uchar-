import {
  ExpenseApprovalStatus,
  ExpenseSource,
  PaymentMethod,
  Prisma,
} from '@prisma/client';
import { AuthUser } from '../../types/bot';
import { Money, MoneyInput, ZERO, assertPositiveAmount } from '../../accounting/calculations/money';

export interface ExpenseDTO {
  id: string;
  branchId: string;
  responsibleId: string;
  approvedById: string | null;
  companyAccountId: string | null;
  amount: Prisma.Decimal;
  currency: string;
  category: string;
  source: ExpenseSource;
  paymentMethod: PaymentMethod;
  approvalStatus: ExpenseApprovalStatus;
  isPersonalDebt: boolean;
  reimbursedAt: Date | null;
  note: string | null;
  expenseDate: Date;
  attachments?: Array<{ id: string; fileId: string }>;
}

export interface ExpenseRepository {
  findById(expenseId: string): Promise<ExpenseDTO | null>;
  createBranchCashExpense(input: {
    branchId: string;
    responsibleId: string;
    cashAccountId: string;
    amount: Prisma.Decimal;
    category: string;
    paymentMethod: PaymentMethod;
    note?: string;
    expenseDate?: Date;
    receiptFileId?: string;
  }): Promise<ExpenseDTO>;
  createCompanyOrPersonalExpense(input: {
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
  }): Promise<ExpenseDTO>;
  approveExpense(expenseId: string, approvedById: string): Promise<ExpenseDTO>;
  reimbursePersonalExpense(input: {
    expenseId: string;
    approvedById: string;
    fromCashAccountId: string;
    branchId: string;
    amount: Prisma.Decimal;
    note: string;
  }): Promise<ExpenseDTO>;
  listPersonalDebts(branchId: string, employeeId?: string): Promise<ExpenseDTO[]>;
  listBranchExpenses(
    branchId: string,
    range?: { from?: Date; to?: Date }
  ): Promise<ExpenseDTO[]>;
  attachReceipt?(expenseId: string, fileId: string): Promise<void>;
  cancelExpense?(expenseId: string, actorId: string, reason: string): Promise<ExpenseDTO>;
}

export class ExpenseService {
  constructor(private readonly repo: ExpenseRepository) {}

  async recordExpense(
    actor: AuthUser,
    input: {
      amount: MoneyInput;
      category: string;
      source: ExpenseSource;
      paymentMethod: PaymentMethod;
      cashAccountId?: string;
      companyAccountId?: string;
      note?: string;
      expenseDate?: Date;
      receiptFileId?: string;
    }
  ): Promise<ExpenseDTO> {
    const amount = assertPositiveAmount(input.amount, 'Xarajat summasi');
    const category = input.category.trim();
    if (!category) {
      throw new Error('INVALID_INPUT: Xarajat turi kiritilishi shart.');
    }

    if (input.source === 'EMPLOYEE_PERSONAL') {
      return this.repo.createCompanyOrPersonalExpense({
        branchId: actor.branchId,
        responsibleId: actor.id,
        amount,
        category,
        source: 'EMPLOYEE_PERSONAL',
        paymentMethod: input.paymentMethod,
        isPersonalDebt: true,
        approvalStatus: 'PENDING',
        note: input.note?.trim(),
        expenseDate: input.expenseDate,
        receiptFileId: input.receiptFileId,
      });
    }

    if (input.source === 'COMPANY_ACCOUNT') {
      return this.repo.createCompanyOrPersonalExpense({
        branchId: actor.branchId,
        responsibleId: actor.id,
        companyAccountId: input.companyAccountId ?? null,
        amount,
        category,
        source: 'COMPANY_ACCOUNT',
        paymentMethod: input.paymentMethod,
        isPersonalDebt: false,
        approvalStatus: actor.role === 'ADMIN' ? 'APPROVED' : 'PENDING',
        note: input.note?.trim(),
        expenseDate: input.expenseDate,
        receiptFileId: input.receiptFileId,
      });
    }

    if (input.paymentMethod !== 'CASH') {
      throw new Error(
        'INVALID_OPERATION: Filial naqd kassasidan faqat naqd (CASH) xarajat kiritiladi.'
      );
    }
    if (!input.cashAccountId) {
      throw new Error('INVALID_INPUT: Filial kassasidan xarajat uchun cashAccountId ko‘rsatilishi shart.');
    }

    return this.repo.createBranchCashExpense({
      branchId: actor.branchId,
      responsibleId: actor.id,
      cashAccountId: input.cashAccountId,
      amount,
      category,
      paymentMethod: 'CASH',
      note: input.note?.trim(),
      expenseDate: input.expenseDate,
      receiptFileId: input.receiptFileId,
    });
  }

  async approveExpense(actor: AuthUser, expenseId: string): Promise<ExpenseDTO> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Xarajatni faqat administrator tasdiqlay oladi.');
    }
    const expense = await this.repo.findById(expenseId);
    if (!expense || expense.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Xarajat topilmadi.');
    }
    return this.repo.approveExpense(expenseId, actor.id);
  }

  async reimbursePersonalExpense(
    actor: AuthUser,
    expenseId: string,
    fromCashAccountId: string
  ): Promise<ExpenseDTO> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Shaxsiy xarajatni faqat administrator qoplab bera oladi.');
    }
    const expense = await this.repo.findById(expenseId);
    if (!expense || expense.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Xarajat topilmadi.');
    }
    if (!expense.isPersonalDebt || expense.approvalStatus === 'REIMBURSED') {
      throw new Error('INVALID_OPERATION: Ushbu xarajat shaxsiy qarzdorlik emas yoki allaqachon qaytarilgan.');
    }

    return this.repo.reimbursePersonalExpense({
      expenseId: expense.id,
      approvedById: actor.id,
      fromCashAccountId,
      branchId: actor.branchId,
      amount: expense.amount,
      note: `Xodim shaxsiy xarajati qoplandi (${expense.category})`,
    });
  }

  async getEmployeePersonalDebtTotal(actor: AuthUser, employeeId?: string): Promise<Money> {
    const targetId = actor.role === 'ADMIN' ? employeeId : actor.id;
    const debts = await this.repo.listPersonalDebts(actor.branchId, targetId);
    return debts.reduce<Money>((sum, item) => sum.plus(item.amount), ZERO);
  }

  async attachReceipt(actor: AuthUser, expenseId: string, fileId: string): Promise<void> {
    const expense = await this.repo.findById(expenseId);
    if (!expense || expense.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Xarajat topilmadi.');
    }
    if (this.repo.attachReceipt) {
      await this.repo.attachReceipt(expenseId, fileId);
    }
  }

  async listTodayExpenses(actor: AuthUser, from: Date, to: Date): Promise<ExpenseDTO[]> {
    const all = await this.repo.listBranchExpenses(actor.branchId, { from, to });
    return actor.role === 'ADMIN'
      ? all
      : all.filter((e) => e.responsibleId === actor.id);
  }

  async cancelExpense(
    actor: AuthUser,
    expenseId: string,
    reason = 'Xato kiritilgan xarajat bekor qilindi'
  ): Promise<ExpenseDTO> {
    const expense = await this.repo.findById(expenseId);
    if (!expense || expense.branchId !== actor.branchId) {
      throw new Error('NOT_FOUND: Xarajat topilmadi.');
    }
    if (expense.approvalStatus === 'REJECTED') {
      throw new Error('INVALID_OPERATION: Ushbu xarajat allaqachon bekor qilingan.');
    }
    if (expense.approvalStatus === 'REIMBURSED') {
      throw new Error('INVALID_OPERATION: Qoplab berilgan xarajatni bekor qilib bo‘lmaydi.');
    }
    if (actor.role !== 'ADMIN' && expense.responsibleId !== actor.id) {
      throw new Error('FORBIDDEN: Faqat o‘zingiz kiritgan xarajatni yoki administrator bekor qila oladi.');
    }
    if (!this.repo.cancelExpense) {
      throw new Error('NOT_IMPLEMENTED: cancelExpense qo‘llab-quvvatlanmaydi.');
    }
    return this.repo.cancelExpense(expenseId, actor.id, reason.trim() || 'Bekor qilindi');
  }
}
