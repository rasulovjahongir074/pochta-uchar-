import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  DuplicateAttemptDTO,
  ParcelRecordDTO,
  ParcelRecordRepository,
  ParcelRecordService,
} from '../src/modules/parcel-records/parcel-record.service';
import { PaymentDTO, PaymentRepository, PaymentService } from '../src/modules/payments/payment.service';
import { AuditLogInput, AuditService } from '../src/modules/users/audit.service';
import { CashAccountDTO, CashRepository, CashService, CashTransactionDTO } from '../src/modules/cash/cash.service';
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

function makeZakasStore() {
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
  const cashTxs: CashTransactionDTO[] = [];
  const payments: PaymentDTO[] = [];
  const clickPayments: Array<{ paymentId: string; amount: Prisma.Decimal }> = [];
  const records: ParcelRecordDTO[] = [];
  const auditLogs: AuditLogInput[] = [];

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

  const paymentRepo: PaymentRepository = {
    async findById(id) { return payments.find((p) => p.id === id) ?? null; },
    async findByIdempotencyKey(key) { return payments.find((p) => p.idempotencyKey === key) ?? null; },
    async findRefundByIdempotencyKey() { return null; },
    async sumRefundsForPayment() { return new Prisma.Decimal(0); },
    async ensureEmployeeCashAccountId() { return 'acc-emp1'; },
    async getDefaultCompanyAccountId() { return 'comp-click-1'; },
    async createCashPayment(input) {
      const p: PaymentDTO = {
        id: `pay-${payments.length + 1}`,
        branchId: input.branchId,
        parcelId: null,
        customerId: null,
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
        idempotencyKey: null,
        note: input.note ?? null,
        occurredAt: new Date(),
      });
      return p;
    },
    async createClickPayment(input) {
      const p: PaymentDTO = {
        id: `pay-${payments.length + 1}`,
        branchId: input.branchId,
        parcelId: null,
        customerId: null,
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
      clickPayments.push({ paymentId: p.id, amount: input.amount });
      return p;
    },
    async createRefund(input) {
      const ref = {
        id: `ref-${payments.length + 1}`,
        branchId: input.branchId,
        paymentId: input.paymentId,
        processedById: input.processedById,
        amount: input.amount,
        method: input.method,
        reason: input.reason,
        status: 'CONFIRMED' as const,
        idempotencyKey: input.idempotencyKey ?? null,
        refundedAt: new Date(),
      };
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
      }
      return ref;
    },
    async listBranchPayments() { return payments; },
    async listClickTransactions() { return []; },
    async reconcileClickTransaction() { throw new Error('Not used'); },
  };

  const recordRepo: ParcelRecordRepository = {
    async findById(id) {
      return records.find((r) => r.id === id) ?? null;
    },
    async findByCode(code) {
      return records.find((r) => r.parcelCode === code) ?? null;
    },
    async createRecord(input) {
      const rec: ParcelRecordDTO = {
        id: `pr-${records.length + 1}`,
        branchId: input.branchId,
        parcelCode: input.parcelCode,
        photoFileId: input.photoFileId,
        photoUrl: input.photoUrl ?? null,
        employeeId: input.employeeId,
        employeeName: '1-Xodim',
        amountReceived: input.amountReceived,
        paymentMethod: input.paymentMethod,
        paymentId: input.paymentId ?? null,
        notes: input.notes ?? null,
        status: input.status ?? 'RECORDED',
        createdAt: new Date(),
      };
      records.push(rec);
      return rec;
    },
    async updateRecord(id, input) {
      const rec = records.find((r) => r.id === id)!;
      rec.parcelCode = input.parcelCode;
      rec.amountReceived = input.amountReceived;
      rec.paymentMethod = input.paymentMethod;
      rec.paymentId = input.paymentId ?? null;
      rec.notes = input.notes ?? null;
      rec.status = input.status;
      return rec;
    },
    async listEmployeeDrafts(branchId, employeeId) {
      return records.filter(
        (r) => r.branchId === branchId && r.employeeId === employeeId && r.status === 'DRAFT'
      );
    },
    async listByBranchAndDateRange(branchId) {
      return records.filter((r) => r.branchId === branchId);
    },
    async listDuplicateAttempts(): Promise<DuplicateAttemptDTO[]> {
      return auditLogs
        .filter((a) => a.action === 'DUPLICATE_PARCEL_RECORD_ATTEMPT')
        .map((a, i) => ({
          id: `dup-${i + 1}`,
          parcelCode: String(a.details?.parcelCode ?? ''),
          attemptedByName: String(a.details?.attemptedByName ?? 'Xodim'),
          createdAt: new Date(),
        }));
    },
  };

  const auditService = new AuditService({
    async create(entry) {
      auditLogs.push(entry);
    },
  });

  return {
    cashService: new CashService(cashRepo),
    paymentService: new PaymentService(paymentRepo),
    recordService: new ParcelRecordService(
      recordRepo,
      new PaymentService(paymentRepo),
      auditService
    ),
    clickPayments,
    payments,
  };
}

describe('ParcelRecord (Zakaslarni rasm va ID orqali hisobga olish)', () => {
  it('links CASH to employee cash, CLICK to company Click, and NONE creates no financial entry', async () => {
    const { cashService, recordService, clickPayments, payments } = makeZakasStore();

    // 1. CASH zakas
    const r1 = await recordService.createParcelRecord(emp1, {
      parcelCode: 'zk-100',
      photoFileId: 'AgACAgIAAxkBAAI1',
      amountReceived: '150000',
      paymentMethod: 'CASH',
      notes: 'Naqd olindi',
    });
    expect(r1.parcelCode).toBe('ZK-100');
    expect(r1.paymentId).toBeTruthy();

    // 2. CLICK zakas (must NOT enter employee cash!)
    const r2 = await recordService.createParcelRecord(emp1, {
      parcelCode: 'zk-101',
      photoFileId: 'AgACAgIAAxkBAAI2',
      amountReceived: '200000',
      paymentMethod: 'CLICK',
    });
    expect(r2.paymentId).toBeTruthy();
    expect(clickPayments).toHaveLength(1);

    // 3. Unpaid zakas (0 / NONE -> no payment created)
    const r3 = await recordService.createParcelRecord(emp1, {
      parcelCode: 'zk-102',
      photoFileId: 'AgACAgIAAxkBAAI3',
      amountReceived: '0',
      paymentMethod: 'NONE',
    });
    expect(r3.paymentId).toBeNull();
    expect(payments).toHaveLength(2);

    // Employee cash balance must be ONLY 150,000 (not 350,000!)
    const cashSummary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    expect(cashSummary.balance.expectedBalance.toFixed(2)).toBe('150000.00');
  });

  it('blocks duplicate parcelCode with warning and logs duplicate attempt for Admin', async () => {
    const { recordService } = makeZakasStore();

    await recordService.createParcelRecord(emp1, {
      parcelCode: 'ZK-555',
      photoFileId: 'file-1',
      amountReceived: '50000',
      paymentMethod: 'CASH',
    });

    await expect(
      recordService.createParcelRecord(emp1, {
        parcelCode: 'zk-555',
        photoFileId: 'file-2',
        amountReceived: '50000',
        paymentMethod: 'CASH',
      })
    ).rejects.toThrow(/Bu zakas ID avval ro‘yxatga olingan/);

    // Employee cannot view Admin report
    await expect(recordService.getAdminReport(emp1)).rejects.toThrow(/FORBIDDEN/);

    // Admin sees 1 record and 1 duplicate attempt
    const report = await recordService.getAdminReport(admin);
    expect(report.totalCount).toBe(1);
    expect(report.duplicateAttempts).toHaveLength(1);
    expect(report.duplicateAttempts[0]!.parcelCode).toBe('ZK-555');
  });

  it('saves DRAFT photo without touching cash, then completes draft into RECORDED + CASH payment', async () => {
    const { cashService, recordService } = makeZakasStore();

    const draft = await recordService.createDraftRecord(emp1, 'draft-photo-1');
    expect(draft.status).toBe('DRAFT');

    // Draft must NOT affect cash or unpaidCount
    let report = await recordService.getAdminReport(admin);
    expect(report.totalCount).toBe(0);
    expect(report.draftCount).toBe(1);
    expect(report.unpaidCount).toBe(0);

    const drafts = await recordService.listEmployeeDrafts(emp1);
    expect(drafts).toHaveLength(1);

    const completed = await recordService.completeDraftRecord(emp1, {
      draftId: draft.id,
      parcelCode: 'zk-900',
      amountReceived: '85000',
      paymentMethod: 'CASH',
      notes: 'Keyin to‘ldirildi',
    });

    expect(completed.status).toBe('RECORDED');
    expect(completed.parcelCode).toBe('ZK-900');
    expect(completed.paymentId).toBeTruthy();

    const cashSummary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    expect(cashSummary.balance.expectedBalance.toFixed(2)).toBe('85000.00');

    report = await recordService.getAdminReport(admin);
    expect(report.totalCount).toBe(1);
    expect(report.draftCount).toBe(0);
  });

  it('finds zakas by code and allows ADMIN to safely correct CASH -> CLICK without deleting financial records', async () => {
    const { cashService, recordService, clickPayments } = makeZakasStore();

    await recordService.createParcelRecord(emp1, {
      parcelCode: 'ZK-321',
      photoFileId: 'photo-321',
      amountReceived: '150000',
      paymentMethod: 'CASH',
    });

    const found = await recordService.findByCode(emp1, 'zk-321');
    expect(found?.parcelCode).toBe('ZK-321');

    // Employee cannot correct
    await expect(
      recordService.correctParcelRecordPayment(emp1, {
        parcelCode: 'ZK-321',
        newAmount: '150000',
        newMethod: 'CLICK',
        reason: 'Xato',
      })
    ).rejects.toThrow(/FORBIDDEN/);

    // Admin corrects CASH -> CLICK
    const corrected = await recordService.correctParcelRecordPayment(admin, {
      parcelCode: 'ZK-321',
      newAmount: '150000',
      newMethod: 'CLICK',
      reason: 'Adashib naqd yozilgan',
    });

    expect(corrected.paymentMethod).toBe('CLICK');
    expect(clickPayments).toHaveLength(1);

    // Cash balance must be reversed back to 0.00!
    const cashSummary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    expect(cashSummary.balance.expectedBalance.toFixed(2)).toBe('0.00');
  });

  it('cancels a mistaken zakas and reverses its cash payment without deleting financial history', async () => {
    const { cashService, recordService } = makeZakasStore();

    await recordService.createParcelRecord(emp1, {
      parcelCode: '1232402',
      photoFileId: 'photo-err',
      amountReceived: '71000',
      paymentMethod: 'CASH',
    });

    const cancelled = await recordService.cancelParcelRecord(emp1, '1232402', 'Xato kiritildi');
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.amountReceived.toFixed(2)).toBe('0.00');

    const cashSummary = await cashService.getAccountBalanceSummary(emp1, 'acc-emp1');
    expect(cashSummary.balance.expectedBalance.toFixed(2)).toBe('0.00');
  });
});
