import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  DebtRecordDTO,
  DebtRepository,
  DebtService,
} from '../src/modules/debts/debt.service';
import {
  ExpenseDTO,
  ExpenseRepository,
  ExpenseService,
} from '../src/modules/expenses/expense.service';
import {
  CashAccountDTO,
  CashRepository,
  CashService,
  CashTransactionDTO,
} from '../src/modules/cash/cash.service';
import { AuthUser } from '../src/types/bot';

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

describe('DebtService (Qarzlar / Bo‘lib to‘lash)', () => {
  it('tracks 40,000 debt with 25,000 paid today + photo, then pays remaining 15,000', async () => {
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
        id: 'tx-open',
        branchId: 'b-1',
        cashAccountId: 'acc-emp1',
        createdById: 'u-emp1',
        type: 'OPENING_BALANCE',
        source: 'OPENING',
        amount: new Prisma.Decimal('100000'),
        status: 'CONFIRMED',
        transferId: null,
        idempotencyKey: null,
        note: null,
        occurredAt: new Date(),
      },
    ];
    const expenses: ExpenseDTO[] = [];
    const debts: DebtRecordDTO[] = [];

    const cashRepo: CashRepository = {
      async findAccountById(id) { return accounts.find((a) => a.id === id) ?? null; },
      async findAccountByOwnerId(ownerId) { return accounts.find((a) => a.ownerId === ownerId) ?? null; },
      async findBranchMainAccount() { return null; },
      async listBranchAccounts() { return accounts; },
      async createAccount() { throw new Error('Not used'); },
      async findTransactionByIdempotencyKey() { return null; },
      async createTransaction() { throw new Error('Not used'); },
      async findTransferByRef() { return null; },
      async executeTransfer() { throw new Error('Not used'); },
      async listConfirmedTransactions(accountId) {
        return cashTxs.filter((t) => t.cashAccountId === accountId && t.status === 'CONFIRMED');
      },
    };

    const expenseRepo: ExpenseRepository = {
      async findById() { return null; },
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
          expenseDate: new Date(),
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
      async createCompanyOrPersonalExpense() { throw new Error('Not used'); },
      async approveExpense() { throw new Error('Not used'); },
      async reimbursePersonalExpense() { throw new Error('Not used'); },
      async listPersonalDebts() { return []; },
      async listBranchExpenses() { return expenses; },
    };

    const debtRepo: DebtRepository = {
      async findById(id) { return debts.find((d) => d.id === id) ?? null; },
      async create(input) {
        const d: DebtRecordDTO = {
          id: `debt-${debts.length + 1}`,
          branchId: input.branchId,
          createdById: input.createdById,
          title: input.title,
          totalAmount: input.totalAmount,
          paidAmount: input.paidAmount,
          photoFileId: input.photoFileId ?? null,
          status: input.status,
          notes: input.notes ?? null,
          createdAt: new Date(),
        };
        debts.push(d);
        return d;
      },
      async updatePayment(id, paidAmount, status) {
        const d = debts.find((x) => x.id === id)!;
        d.paidAmount = paidAmount;
        d.status = status;
        return d;
      },
      async listByBranch(branchId, onlyOpen) {
        return debts.filter(
          (d) => d.branchId === branchId && (!onlyOpen || d.status !== 'PAID')
        );
      },
    };

    const cashService = new CashService(cashRepo);
    const expenseService = new ExpenseService(expenseRepo);
    const debtService = new DebtService(debtRepo, expenseService, cashService);

    // Day 1: 40,000 taxi debt, 25,000 paid today + photo
    const debt = await debtService.createDebt(emp1, {
      title: 'Taksi katta karobka',
      totalAmount: '40000',
      initialPaidAmount: '25000',
      photoFileId: 'taxi-box-photo-1',
    });

    expect(debt.status).toBe('PARTIAL');
    expect(debt.photoFileId).toBe('taxi-box-photo-1');
    expect((await cashService.getAccountBalanceSummary(emp1, 'acc-emp1')).balance.expectedBalance.toFixed(2)).toBe('75000.00');

    // Over-payment (> 15,000) must be blocked
    await expect(
      debtService.payInstallment(emp1, { debtId: debt.id, payAmount: '20000' })
    ).rejects.toThrow(/INVALID_AMOUNT/);

    // Day 2: pay remaining 15,000
    const paid = await debtService.payInstallment(emp1, {
      debtId: debt.id,
      payAmount: '15000',
    });
    expect(paid.status).toBe('PAID');
    expect(paid.paidAmount.toFixed(2)).toBe('40000.00');
    expect((await cashService.getAccountBalanceSummary(emp1, 'acc-emp1')).balance.expectedBalance.toFixed(2)).toBe('60000.00');
    expect(await debtService.listOpenDebts(emp1)).toHaveLength(0);
  });
});
