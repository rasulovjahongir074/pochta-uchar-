import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  ExpenseDTO,
  ExpenseRepository,
  ExpenseService,
} from '../src/modules/expenses/expense.service';
import {
  DailyClosingDTO,
  DailyClosingRepository,
  DailyClosingService,
} from '../src/accounting/closing/daily-closing.service';
import {
  CashAccountDTO,
  CashRepository,
  CashService,
  CashTransactionDTO,
} from '../src/modules/cash/cash.service';
import { AuthUser } from '../src/types/bot';

const admin: AuthUser = {
  id: 'u-admin',
  telegramId: 1001n,
  fullName: 'Admin',
  username: 'admin',
  phone: null,
  role: 'ADMIN',
  branchId: 'b-1',
  branchName: 'Asosiy Filial',
  isActive: true,
};

const emp1: AuthUser = {
  id: 'u-emp1',
  telegramId: 2001n,
  fullName: '1-Xodim',
  username: 'emp1',
  phone: null,
  role: 'EMPLOYEE',
  branchId: 'b-1',
  branchName: 'Asosiy Filial',
  isActive: true,
};

function makeExpenseAndClosingStore() {
  const accounts: CashAccountDTO[] = [
    {
      id: 'acc-emp1',
      branchId: 'b-1',
      ownerId: 'u-emp1',
      name: '1-Xodim kassasi',
      type: 'EMPLOYEE_CASH',
      currency: 'UZS',
      isActive: true,
    },
  ];
  const cashTxs: CashTransactionDTO[] = [
    {
      id: 'ctx-open',
      branchId: 'b-1',
      cashAccountId: 'acc-emp1',
      createdById: 'u-emp1',
      type: 'OPENING_BALANCE',
      source: 'OPENING',
      amount: new Prisma.Decimal('200000'),
      status: 'CONFIRMED',
      transferId: null,
      idempotencyKey: null,
      note: null,
      occurredAt: new Date(),
    },
  ];
  const expenses: ExpenseDTO[] = [];
  const closings: DailyClosingDTO[] = [];

  const cashRepo: CashRepository = {
    async findAccountById(id) {
      return accounts.find((a) => a.id === id) ?? null;
    },
    async findAccountByOwnerId(ownerId) {
      return accounts.find((a) => a.ownerId === ownerId) ?? null;
    },
    async findBranchMainAccount() {
      return null;
    },
    async listBranchAccounts() {
      return accounts;
    },
    async createAccount(input) {
      const a: CashAccountDTO = {
        id: `acc-${accounts.length + 1}`,
        branchId: input.branchId,
        ownerId: input.ownerId ?? null,
        name: input.name,
        type: input.type,
        currency: 'UZS',
        isActive: true,
      };
      accounts.push(a);
      return a;
    },
    async findTransactionByIdempotencyKey() {
      return null;
    },
    async createTransaction(input) {
      const tx: CashTransactionDTO = {
        id: `ctx-${cashTxs.length + 1}`,
        branchId: input.branchId,
        cashAccountId: input.cashAccountId,
        createdById: input.createdById,
        type: input.type,
        source: input.source,
        amount: input.amount,
        status: 'CONFIRMED',
        transferId: null,
        idempotencyKey: input.idempotencyKey ?? null,
        note: input.note ?? null,
        occurredAt: input.occurredAt ?? new Date(),
      };
      cashTxs.push(tx);
      return tx;
    },
    async findTransferByRef() {
      return null;
    },
    async executeTransfer() {
      throw new Error('Not used');
    },
    async listConfirmedTransactions(accountId) {
      return cashTxs.filter((t) => t.cashAccountId === accountId && t.status === 'CONFIRMED');
    },
  };

  const expenseRepo: ExpenseRepository = {
    async findById(id) {
      return expenses.find((e) => e.id === id) ?? null;
    },
    async createBranchCashExpense(input) {
      const e: ExpenseDTO = {
        id: `exp-${expenses.length + 1}`,
        branchId: input.branchId,
        responsibleId: input.responsibleId,
        approvedById: null,
        companyAccountId: null,
        amount: input.amount,
        currency: 'UZS',
        category: input.category,
        source: 'BRANCH_CASH',
        paymentMethod: input.paymentMethod,
        approvalStatus: 'APPROVED',
        isPersonalDebt: false,
        reimbursedAt: null,
        note: input.note ?? null,
        expenseDate: input.expenseDate ?? new Date(),
      };
      expenses.push(e);
      cashTxs.push({
        id: `ctx-${cashTxs.length + 1}`,
        branchId: input.branchId,
        cashAccountId: input.cashAccountId,
        createdById: input.responsibleId,
        type: 'EXPENSE_PAYMENT',
        source: 'EXPENSE',
        amount: input.amount,
        status: 'CONFIRMED',
        transferId: null,
        idempotencyKey: null,
        note: input.note ?? null,
        occurredAt: new Date(),
      });
      return e;
    },
    async createCompanyOrPersonalExpense(input) {
      const e: ExpenseDTO = {
        id: `exp-${expenses.length + 1}`,
        branchId: input.branchId,
        responsibleId: input.responsibleId,
        approvedById: null,
        companyAccountId: input.companyAccountId ?? null,
        amount: input.amount,
        currency: 'UZS',
        category: input.category,
        source: input.source,
        paymentMethod: input.paymentMethod,
        approvalStatus: input.approvalStatus,
        isPersonalDebt: input.isPersonalDebt,
        reimbursedAt: null,
        note: input.note ?? null,
        expenseDate: input.expenseDate ?? new Date(),
      };
      expenses.push(e);
      return e;
    },
    async approveExpense(id, approvedById) {
      const e = expenses.find((x) => x.id === id)!;
      e.approvalStatus = 'APPROVED';
      e.approvedById = approvedById;
      return e;
    },
    async reimbursePersonalExpense(input) {
      const e = expenses.find((x) => x.id === input.expenseId)!;
      e.approvalStatus = 'REIMBURSED';
      e.approvedById = input.approvedById;
      e.isPersonalDebt = false;
      e.reimbursedAt = new Date();
      cashTxs.push({
        id: `ctx-${cashTxs.length + 1}`,
        branchId: input.branchId,
        cashAccountId: input.fromCashAccountId,
        createdById: input.approvedById,
        type: 'EMPLOYEE_DEBT_REPAYMENT',
        source: 'PERSONAL_EXPENSE_REIMBURSEMENT',
        amount: input.amount,
        status: 'CONFIRMED',
        transferId: null,
        idempotencyKey: null,
        note: input.note,
        occurredAt: new Date(),
      });
      return e;
    },
    async listPersonalDebts(branchId, employeeId) {
      return expenses.filter(
        (e) =>
          e.branchId === branchId &&
          e.isPersonalDebt &&
          (!employeeId || e.responsibleId === employeeId)
      );
    },
    async listBranchExpenses(branchId) {
      return expenses.filter((e) => e.branchId === branchId);
    },
  };

  const closingRepo: DailyClosingRepository = {
    async findById(id) {
      return closings.find((c) => c.id === id) ?? null;
    },
    async findByAccountAndDate(cashAccountId, closingDate) {
      return (
        closings.find(
          (c) =>
            c.cashAccountId === cashAccountId &&
            c.closingDate.getTime() === closingDate.getTime()
        ) ?? null
      );
    },
    async listEmployeePaymentsForDate() {
      return [];
    },
    async createClosing(data) {
      const c: DailyClosingDTO = {
        id: `cls-${closings.length + 1}`,
        branchId: data.branchId,
        cashAccountId: data.cashAccountId,
        employeeId: data.employeeId,
        reviewedById: null,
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
        adminNote: null,
        status: 'SUBMITTED',
        reviewedAt: null,
      };
      closings.push(c);
      return c;
    },
    async reviewClosing(input) {
      const c = closings.find((x) => x.id === input.closingId)!;
      c.status = input.status;
      c.reviewedById = input.reviewedById;
      c.reviewedAt = new Date();
      c.adminNote = input.adminNote ?? null;
      return c;
    },
    async recordAdjustment(input) {
      const c = closings.find((x) => x.id === input.closingId)!;
      c.status = 'ADJUSTED';
      c.reviewedById = input.adminId;
      c.adminNote = input.reason;
      cashTxs.push({
        id: `ctx-${cashTxs.length + 1}`,
        branchId: input.branchId,
        cashAccountId: input.cashAccountId,
        createdById: input.adminId,
        type: 'CORRECTION',
        source: 'ADMIN_CLOSING_ADJUSTMENT',
        amount: input.amount,
        status: 'CONFIRMED',
        transferId: null,
        idempotencyKey: null,
        note: input.reason,
        occurredAt: new Date(),
      });
      return c;
    },
    async listByBranchAndDate(branchId, closingDate) {
      return closings.filter(
        (c) => c.branchId === branchId && c.closingDate.getTime() === closingDate.getTime()
      );
    },
  };

  return { cashRepo, expenseRepo, closingRepo };
}

describe('Expenses & Daily Closing', () => {
  it('4 & 5: records personal expense as debt without touching cash until reimbursed, and deducts branch cash expense', async () => {
    const { cashRepo, expenseRepo } = makeExpenseAndClosingStore();
    const cashService = new CashService(cashRepo);
    const expenseService = new ExpenseService(expenseRepo);

    // Personal expense: cash balance stays 200,000
    const personal = await expenseService.recordExpense(emp1, {
      amount: '50000',
      category: 'Kantselyariya',
      source: 'EMPLOYEE_PERSONAL',
      paymentMethod: 'CASH',
      note: 'Qog‘oz olindi',
    });

    expect(personal.isPersonalDebt).toBe(true);
    let summary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    expect(summary.balance.expectedBalance.toFixed(2)).toBe('200000.00');
    expect((await expenseService.getEmployeePersonalDebtTotal(emp1)).toFixed(2)).toBe('50000.00');

    // Branch cash expense: cash balance drops by 30,000 -> 170,000
    await expenseService.recordExpense(emp1, {
      amount: '30000',
      category: 'Taksi',
      source: 'BRANCH_CASH',
      paymentMethod: 'CASH',
      cashAccountId: 'acc-emp1',
    });
    summary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    expect(summary.balance.expectedBalance.toFixed(2)).toBe('170000.00');

    // Employee cannot reimburse themselves; Admin reimburses from acc-emp1 -> 120,000
    await expect(
      expenseService.reimbursePersonalExpense(emp1, personal.id, 'acc-emp1')
    ).rejects.toThrow(/FORBIDDEN/);

    await expenseService.reimbursePersonalExpense(admin, personal.id, 'acc-emp1');
    summary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    expect(summary.balance.expectedBalance.toFixed(2)).toBe('120000.00');
    expect((await expenseService.getEmployeePersonalDebtTotal(emp1)).toFixed(2)).toBe('0.00');
  });

  it('8 & 10: enforces note on closing discrepancy, blocks duplicate closing, and restricts review/adjustment to ADMIN', async () => {
    const { cashRepo, closingRepo } = makeExpenseAndClosingStore();
    const cashService = new CashService(cashRepo);
    const closingService = new DailyClosingService(closingRepo, cashService);

    // Shortage without note -> rejected
    await expect(
      closingService.submitClosing(emp1, {
        cashAccountId: 'acc-emp1',
        actualBalance: '190000',
      })
    ).rejects.toThrow(/INVALID_INPUT/);

    // Shortage with note -> accepted
    const closing = await closingService.submitClosing(emp1, {
      cashAccountId: 'acc-emp1',
      actualBalance: '190000',
      employeeNote: '10 000 so‘m qaytimda xatolik',
    });

    expect(closing.shortageAmount.toFixed(2)).toBe('10000.00');
    expect(closing.surplusAmount.toFixed(2)).toBe('0.00');
    expect(closing.status).toBe('SUBMITTED');

    // Duplicate closing on same day -> blocked
    await expect(
      closingService.submitClosing(emp1, {
        cashAccountId: 'acc-emp1',
        actualBalance: '190000',
        employeeNote: 'Qayta yuborish',
      })
    ).rejects.toThrow(/DUPLICATE/);

    // Employee cannot review or adjust closed report
    await expect(
      closingService.reviewClosing(emp1, closing.id, 'APPROVED')
    ).rejects.toThrow(/FORBIDDEN/);

    await expect(
      closingService.adjustClosing(emp1, closing.id, '10000', 'O‘zim tuzatdim')
    ).rejects.toThrow(/FORBIDDEN/);

    // Admin approves & can adjust
    const approved = await closingService.reviewClosing(admin, closing.id, 'APPROVED', 'Tekshirildi');
    expect(approved.status).toBe('APPROVED');
  });
});
