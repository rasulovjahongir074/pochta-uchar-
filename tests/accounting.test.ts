import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  calculateClosingDiscrepancy,
  calculateExpectedCashBalance,
  calculateRevenueBreakdown,
} from '../src/accounting/calculations/cash-balance';
import { expandShortSum } from '../src/accounting/calculations/money';
import { summarizeClickTransactions } from '../src/accounting/reconciliation/click-reconciliation';
import {
  CashAccountDTO,
  CashRepository,
  CashService,
  CashTransactionDTO,
  CashTransferDTO,
} from '../src/modules/cash/cash.service';
import {
  ClickTransactionDTO,
  PaymentDTO,
  PaymentRefundDTO,
  PaymentRepository,
  PaymentService,
} from '../src/modules/payments/payment.service';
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

const emp2: AuthUser = {
  id: 'u-emp2',
  telegramId: 2002n,
  fullName: '2-Xodim',
  username: 'emp2',
  phone: null,
  role: 'EMPLOYEE',
  branchId: 'b-1',
  branchName: 'Asosiy Filial',
  isActive: true,
};

function makeInMemoryAccountingStore() {
  const accounts: CashAccountDTO[] = [
    {
      id: 'acc-main',
      branchId: 'b-1',
      ownerId: null,
      name: 'Filial umumiy kassasi',
      type: 'BRANCH_MAIN_CASH',
      currency: 'UZS',
      isActive: true,
    },
    {
      id: 'acc-emp1',
      branchId: 'b-1',
      ownerId: 'u-emp1',
      name: '1-Xodim kassasi',
      type: 'EMPLOYEE_CASH',
      currency: 'UZS',
      isActive: true,
    },
    {
      id: 'acc-emp2',
      branchId: 'b-1',
      ownerId: 'u-emp2',
      name: '2-Xodim kassasi',
      type: 'EMPLOYEE_CASH',
      currency: 'UZS',
      isActive: true,
    },
  ];
  const cashTxs: CashTransactionDTO[] = [];
  const transfers: CashTransferDTO[] = [];
  const payments: PaymentDTO[] = [];
  const refunds: PaymentRefundDTO[] = [];
  const clickTxs: ClickTransactionDTO[] = [];

  const cashRepo: CashRepository = {
    async findAccountById(id) {
      return accounts.find((a) => a.id === id) ?? null;
    },
    async findAccountByOwnerId(ownerId) {
      return accounts.find((a) => a.ownerId === ownerId) ?? null;
    },
    async findBranchMainAccount(branchId) {
      return accounts.find((a) => a.branchId === branchId && a.type === 'BRANCH_MAIN_CASH') ?? null;
    },
    async listBranchAccounts(branchId) {
      return accounts.filter((a) => a.branchId === branchId);
    },
    async createAccount(input) {
      const acc: CashAccountDTO = {
        id: `acc-${accounts.length + 1}`,
        branchId: input.branchId,
        ownerId: input.ownerId ?? null,
        name: input.name,
        type: input.type,
        currency: 'UZS',
        isActive: true,
      };
      accounts.push(acc);
      return acc;
    },
    async findTransactionByIdempotencyKey(key) {
      return cashTxs.find((t) => t.idempotencyKey === key) ?? null;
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
    async findTransferByRef(ref) {
      return transfers.find((t) => t.transferRef === ref) ?? null;
    },
    async executeTransfer(input) {
      const trf: CashTransferDTO = {
        id: `trf-${transfers.length + 1}`,
        transferRef: input.transferRef,
        branchId: input.branchId,
        fromAccountId: input.fromAccountId,
        toAccountId: input.toAccountId,
        initiatedById: input.initiatedById,
        amount: input.amount,
        note: input.note ?? null,
        transferredAt: new Date(),
      };
      transfers.push(trf);
      cashTxs.push(
        {
          id: `ctx-${cashTxs.length + 1}`,
          branchId: input.branchId,
          cashAccountId: input.fromAccountId,
          createdById: input.initiatedById,
          type: 'TRANSFER_OUT',
          source: 'CASH_TRANSFER',
          amount: input.amount,
          status: 'CONFIRMED',
          transferId: trf.id,
          idempotencyKey: `${input.transferRef}:OUT`,
          note: input.note ?? null,
          occurredAt: new Date(),
        },
        {
          id: `ctx-${cashTxs.length + 2}`,
          branchId: input.branchId,
          cashAccountId: input.toAccountId,
          createdById: input.initiatedById,
          type: 'TRANSFER_IN',
          source: 'CASH_TRANSFER',
          amount: input.amount,
          status: 'CONFIRMED',
          transferId: trf.id,
          idempotencyKey: `${input.transferRef}:IN`,
          note: input.note ?? null,
          occurredAt: new Date(),
        }
      );
      return trf;
    },
    async listConfirmedTransactions(accountId) {
      return cashTxs.filter((t) => t.cashAccountId === accountId && t.status === 'CONFIRMED');
    },
  };

  const paymentRepo: PaymentRepository = {
    async findById(id) {
      return payments.find((p) => p.id === id) ?? null;
    },
    async findByIdempotencyKey(key) {
      return payments.find((p) => p.idempotencyKey === key) ?? null;
    },
    async findRefundByIdempotencyKey(key) {
      return refunds.find((r) => r.idempotencyKey === key) ?? null;
    },
    async sumRefundsForPayment(paymentId) {
      return refunds
        .filter((r) => r.paymentId === paymentId)
        .reduce((s, r) => s.plus(r.amount), new Prisma.Decimal(0));
    },
    async ensureEmployeeCashAccountId(user) {
      return accounts.find((a) => a.ownerId === user.id)!.id;
    },
    async getDefaultCompanyAccountId() {
      return 'comp-click-1';
    },
    async createCashPayment(input) {
      const p: PaymentDTO = {
        id: `pay-${payments.length + 1}`,
        branchId: input.branchId,
        parcelId: input.parcelId ?? null,
        customerId: input.customerId ?? null,
        receivedById: input.receivedById,
        amount: input.amount,
        currency: 'UZS',
        method: 'CASH',
        category: input.category,
        status: 'CONFIRMED',
        idempotencyKey: input.idempotencyKey ?? null,
        note: input.note ?? null,
        paidAt: new Date(),
      };
      payments.push(p);
      cashTxs.push({
        id: `ctx-${cashTxs.length + 1}`,
        branchId: input.branchId,
        cashAccountId: input.cashAccountId,
        createdById: input.receivedById,
        type: 'PARCEL_PAYMENT',
        source: input.category,
        amount: input.amount,
        status: 'CONFIRMED',
        transferId: null,
        idempotencyKey: input.idempotencyKey ? `${input.idempotencyKey}:CASH` : null,
        note: input.note ?? null,
        occurredAt: new Date(),
      });
      return p;
    },
    async createClickPayment(input) {
      const p: PaymentDTO = {
        id: `pay-${payments.length + 1}`,
        branchId: input.branchId,
        parcelId: input.parcelId ?? null,
        customerId: input.customerId ?? null,
        receivedById: input.receivedById,
        amount: input.amount,
        currency: 'UZS',
        method: 'CLICK',
        category: input.category,
        status: 'CONFIRMED',
        idempotencyKey: input.idempotencyKey ?? null,
        note: input.note ?? null,
        paidAt: new Date(),
      };
      payments.push(p);
      clickTxs.push({
        id: `clk-${clickTxs.length + 1}`,
        branchId: input.branchId,
        companyAccountId: input.companyAccountId,
        paymentId: p.id,
        externalTransId: input.externalTransId ?? null,
        amount: input.amount,
        status: 'PENDING',
        isReconciled: false,
        reconciledAt: null,
        note: input.note ?? null,
        occurredAt: new Date(),
      });
      return p;
    },
    async createRefund(input) {
      const ref: PaymentRefundDTO = {
        id: `ref-${refunds.length + 1}`,
        branchId: input.branchId,
        paymentId: input.paymentId,
        processedById: input.processedById,
        amount: input.amount,
        method: input.method,
        reason: input.reason,
        status: 'CONFIRMED',
        idempotencyKey: input.idempotencyKey ?? null,
        refundedAt: new Date(),
      };
      refunds.push(ref);
      const p = payments.find((x) => x.id === input.paymentId)!;
      p.status = input.newPaymentStatus;

      if (input.method === 'CASH' && input.cashAccountId) {
        cashTxs.push({
          id: `ctx-${cashTxs.length + 1}`,
          branchId: input.branchId,
          cashAccountId: input.cashAccountId,
          createdById: input.processedById,
          type: 'REFUND_OUTFLOW',
          source: 'PAYMENT_REFUND',
          amount: input.amount,
          status: 'CONFIRMED',
          transferId: null,
          idempotencyKey: null,
          note: input.reason,
          occurredAt: new Date(),
        });
      } else if (input.method === 'CLICK') {
        const c = clickTxs.find((x) => x.paymentId === input.paymentId);
        if (c) c.status = 'REFUNDED';
      }
      return ref;
    },
    async listBranchPayments(branchId) {
      return payments.filter((p) => p.branchId === branchId);
    },
    async listClickTransactions(branchId) {
      return clickTxs.filter((c) => c.branchId === branchId);
    },
    async reconcileClickTransaction(id, status, note) {
      const c = clickTxs.find((x) => x.id === id)!;
      c.status = status;
      c.isReconciled = status === 'CONFIRMED';
      c.reconciledAt = status === 'CONFIRMED' ? new Date() : null;
      if (note) c.note = note;
      return c;
    },
    async attachClickReceipt(paymentId, receiptFileId) {
      const c = clickTxs.find((x) => x.paymentId === paymentId)!;
      c.receiptFileId = receiptFileId;
      return c;
    },
    async listClickWithoutReceipt(branchId) {
      return clickTxs.filter((c) => c.branchId === branchId && !c.receiptFileId);
    },
  };

  return { cashRepo, paymentRepo, cashTxs, clickTxs };
}

describe('Core Accounting: Cash, Click, COD separation, Transfers & Refunds', () => {
  it('1 & 2: adds CASH payment to employee cash account and NEVER adds CLICK to cash', async () => {
    const { cashRepo, paymentRepo, clickTxs } = makeInMemoryAccountingStore();
    const cashService = new CashService(cashRepo);
    const paymentService = new PaymentService(paymentRepo);

    await paymentService.recordPayment(emp1, {
      amount: '120000',
      method: 'CASH',
      category: 'PARCEL_COD',
    });

    await paymentService.recordPayment(emp1, {
      amount: '250000',
      method: 'CLICK',
      category: 'DELIVERY_FEE',
    });

    const summary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    expect(summary.balance.cashRevenue.toFixed(2)).toBe('120000.00');
    expect(summary.balance.expectedBalance.toFixed(2)).toBe('120000.00');
    expect(clickTxs).toHaveLength(1);
    expect(clickTxs[0]!.amount.toFixed(2)).toBe('250000.00');
  });

  it('records morning opening balance and adds it to expectedBalance', async () => {
    const { cashRepo } = makeInMemoryAccountingStore();
    const cashService = new CashService(cashRepo);

    await cashService.recordOpeningBalance(emp1, {
      cashAccountId: 'acc-emp1',
      amount: '100000',
      note: 'Ertalabki qaytim',
    });

    const summary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    expect(summary.balance.openingBalance.toFixed(2)).toBe('100000.00');
    expect(summary.balance.expectedBalance.toFixed(2)).toBe('100000.00');
  });

  it('attaches Click receipt photo later without blocking initial Click payment', async () => {
    const { paymentRepo } = makeInMemoryAccountingStore();
    const paymentService = new PaymentService(paymentRepo);

    const p = await paymentService.recordPayment(emp1, {
      amount: '75000',
      method: 'CLICK',
      category: 'PARCEL_COD',
      note: 'Zakas #ZK-77',
    });

    let missing = await paymentService.listClickWithoutReceipt(emp1);
    expect(missing).toHaveLength(1);
    expect(missing[0]!.paymentId).toBe(p.id);

    const updated = await paymentService.attachClickReceipt(emp1, p.id, 'click-photo-file-id');
    expect(updated.receiptFileId).toBe('click-photo-file-id');

    missing = await paymentService.listClickWithoutReceipt(emp1);
    expect(missing).toHaveLength(0);
  });

  it('3: separates PARCEL_COD from branch service income', () => {
    const breakdown = calculateRevenueBreakdown([
      { amount: '300000', method: 'CASH', category: 'PARCEL_COD', status: 'CONFIRMED' },
      { amount: '25000', method: 'CASH', category: 'DELIVERY_FEE', status: 'CONFIRMED' },
      { amount: '15000', method: 'CLICK', category: 'COMMISSION', status: 'CONFIRMED' },
    ]);

    expect(breakdown.parcelCodTotal.toFixed(2)).toBe('300000.00');
    expect(breakdown.serviceIncomeTotal.toFixed(2)).toBe('40000.00');
    expect(breakdown.cashGross.toFixed(2)).toBe('325000.00');
    expect(breakdown.clickGross.toFixed(2)).toBe('15000.00');
  });

  it('6: transfers cash between accounts without double-counting', async () => {
    const { cashRepo, paymentRepo } = makeInMemoryAccountingStore();
    const cashService = new CashService(cashRepo);
    const paymentService = new PaymentService(paymentRepo);

    await paymentService.recordPayment(emp1, {
      amount: '500000',
      method: 'CASH',
      category: 'PARCEL_COD',
    });

    const trf1 = await cashService.transferCash(emp1, {
      fromAccountId: 'acc-emp1',
      toAccountId: 'acc-main',
      amount: '300000',
      transferRef: 'TRF-TEST-1',
    });

    // Idempotent retry with same transferRef should not double-count
    const trf2 = await cashService.transferCash(emp1, {
      fromAccountId: 'acc-emp1',
      toAccountId: 'acc-main',
      amount: '300000',
      transferRef: 'TRF-TEST-1',
    });

    expect(trf1.id).toBe(trf2.id);

    const empSummary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    const mainSummary = await cashService.getAccountBalanceSummary(admin, 'acc-main');

    expect(empSummary.balance.expectedBalance.toFixed(2)).toBe('200000.00');
    expect(mainSummary.balance.expectedBalance.toFixed(2)).toBe('300000.00');
  });

  it('7 & 9: handles refunds accurately, blocks over-refund, and enforces idempotency', async () => {
    const { cashRepo, paymentRepo } = makeInMemoryAccountingStore();
    const cashService = new CashService(cashRepo);
    const paymentService = new PaymentService(paymentRepo);

    const p1 = await paymentService.recordPayment(emp1, {
      amount: '100000',
      method: 'CASH',
      category: 'DELIVERY_FEE',
      idempotencyKey: 'PAY-1',
    });
    // Duplicate idempotencyKey returns existing without adding twice
    const p1Dup = await paymentService.recordPayment(emp1, {
      amount: '100000',
      method: 'CASH',
      category: 'DELIVERY_FEE',
      idempotencyKey: 'PAY-1',
    });
    expect(p1Dup.id).toBe(p1.id);

    await paymentService.refundPayment(emp1, {
      paymentId: p1.id,
      amount: '40000',
      reason: 'Qisman qaytarish',
      idempotencyKey: 'REF-1',
    });

    await expect(
      paymentService.refundPayment(emp1, {
        paymentId: p1.id,
        amount: '70000',
        reason: 'Ortiqcha qaytarish',
      })
    ).rejects.toThrow(/INVALID_AMOUNT/);

    const empSummary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    expect(empSummary.balance.expectedBalance.toFixed(2)).toBe('60000.00');
  });

  it('10 & 12: blocks employee from viewing another employee cash and rejects invalid amounts', async () => {
    const { cashRepo, paymentRepo } = makeInMemoryAccountingStore();
    const cashService = new CashService(cashRepo);
    const paymentService = new PaymentService(paymentRepo);

    await expect(
      cashService.getAccountBalanceSummary(emp1, 'acc-emp2')
    ).rejects.toThrow(/FORBIDDEN/);

    await expect(
      paymentService.recordPayment(emp1, {
        amount: '0',
        method: 'CASH',
        category: 'PARCEL_COD',
      })
    ).rejects.toThrow(/INVALID_AMOUNT/);

    await expect(
      paymentService.recordPayment(emp1, {
        amount: '-5000',
        method: 'CASH',
        category: 'PARCEL_COD',
      })
    ).rejects.toThrow(/INVALID_AMOUNT/);
  });

  it('computes expected cash balance, closing discrepancy, and Click summary accurately', () => {
    const balance = calculateExpectedCashBalance({
      openingBalance: '100000',
      cashRevenue: '450000',
      cashInflows: '50000',
      transfersIn: '0',
      cashExpenses: '30000',
      refundsOut: '20000',
      transfersOut: '200000',
    });
    expect(balance.expectedBalance.toFixed(2)).toBe('350000.00');

    const shortage = calculateClosingDiscrepancy('350000', '340000');
    expect(shortage.shortageAmount.toFixed(2)).toBe('10000.00');
    expect(shortage.surplusAmount.toFixed(2)).toBe('0.00');

    const surplus = calculateClosingDiscrepancy('350000', '365000');
    expect(surplus.shortageAmount.toFixed(2)).toBe('0.00');
    expect(surplus.surplusAmount.toFixed(2)).toBe('15000.00');

    const clickSum = summarizeClickTransactions(
      [
        { amount: '100000', status: 'CONFIRMED', isReconciled: true },
        { amount: '50000', status: 'PENDING', isReconciled: false },
        { amount: '20000', status: 'REFUNDED', isReconciled: true },
      ],
      '135000'
    );
    expect(clickSum.netClickRevenue.toFixed(2)).toBe('130000.00');
    expect(clickSum.discrepancyAmount.toFixed(2)).toBe('5000.00');
  });

  it('expands short sum inputs like 25 -> 25000 while keeping 0 unchanged', () => {
    expect(expandShortSum('25')).toBe('25000');
    expect(expandShortSum('150')).toBe('150000');
    expect(expandShortSum('25000')).toBe('25000');
    expect(expandShortSum('0')).toBe('0');
  });
});
