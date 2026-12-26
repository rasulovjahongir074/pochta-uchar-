import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { LlmClient } from '../src/ai/openai-client';
import { FinanceAiService } from '../src/ai/finance/finance-ai.service';
import { DirectorAiService } from '../src/ai/director/director-ai.service';
import { ReceiptOcrService } from '../src/ai/receipt/receipt-ocr.service';
import { ParcelOcrService } from '../src/ai/receipt/parcel-ocr.service';
import { getTashkentDateParts } from '../src/modules/notifications/scheduler.service';
import { ParcelAiService } from '../src/ai/parcel/parcel-ai.service';
import { AlertAiService } from '../src/ai/alerts/alert-ai.service';
import { ReportRepository, ReportService } from '../src/modules/reports/report.service';
import { CashRepository, CashService } from '../src/modules/cash/cash.service';
import { ExpenseRepository } from '../src/modules/expenses/expense.service';
import { ParcelRepository } from '../src/modules/parcels/parcel.service';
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

function makeAiTestDeps() {
  const cashRepo: CashRepository = {
    async findAccountById() { return null; },
    async findAccountByOwnerId() { return null; },
    async findBranchMainAccount() { return null; },
    async listBranchAccounts() { return []; },
    async createAccount() { throw new Error('Not used'); },
    async findTransactionByIdempotencyKey() { return null; },
    async createTransaction() { throw new Error('Not used'); },
    async findTransferByRef() { return null; },
    async executeTransfer() { throw new Error('Not used'); },
    async listConfirmedTransactions() { return []; },
  };

  const reportRepo: ReportRepository = {
    async listPayments() {
      return [
        {
          id: 'p-1',
          branchId: 'b-1',
          parcelId: null,
          customerId: null,
          receivedById: 'u-emp1',
          amount: new Prisma.Decimal('300000'),
          currency: 'UZS',
          method: 'CASH',
          category: 'PARCEL_COD',
          status: 'CONFIRMED',
          idempotencyKey: null,
          note: null,
          paidAt: new Date(),
        },
      ];
    },
    async listClickTransactions() {
      return [
        {
          id: 'clk-1',
          branchId: 'b-1',
          companyAccountId: 'comp-1',
          paymentId: null,
          externalTransId: null,
          amount: new Prisma.Decimal('50000'),
          status: 'PENDING',
          isReconciled: false,
          reconciledAt: null,
          note: null,
          occurredAt: new Date(),
        },
      ];
    },
    async listExpenses() { return []; },
    async listDailyClosings() {
      return [
        {
          id: 'c-1',
          branchId: 'b-1',
          cashAccountId: 'acc-emp1',
          employeeId: 'u-emp1',
          reviewedById: null,
          closingDate: new Date(),
          openingBalance: new Prisma.Decimal('0'),
          cashRevenue: new Prisma.Decimal('300000'),
          clickRevenue: new Prisma.Decimal('0'),
          cashInflows: new Prisma.Decimal('0'),
          cashExpenses: new Prisma.Decimal('0'),
          transfersOut: new Prisma.Decimal('0'),
          refundsOut: new Prisma.Decimal('0'),
          parcelCodTotal: new Prisma.Decimal('300000'),
          serviceIncome: new Prisma.Decimal('0'),
          expectedBalance: new Prisma.Decimal('300000'),
          actualBalance: new Prisma.Decimal('290000'),
          shortageAmount: new Prisma.Decimal('10000'),
          surplusAmount: new Prisma.Decimal('0'),
          employeeNote: 'Kamomad',
          adminNote: null,
          status: 'SUBMITTED',
          reviewedAt: null,
        },
      ];
    },
    async getParcelCounts() {
      return { total: 5, inBranchOrPending: 2, delivered: 3, returned: 0 };
    },
    async getCustomerCounts() {
      return { totalCustomers: 4, visitsInPeriod: 2 };
    },
    async listEmployees() {
      return [{ id: 'u-emp1', fullName: '1-Xodim' }];
    },
  };

  const expenseRepo: ExpenseRepository = {
    async findById() { return null; },
    async createBranchCashExpense() { throw new Error('Not used'); },
    async createCompanyOrPersonalExpense() { throw new Error('Not used'); },
    async approveExpense() { throw new Error('Not used'); },
    async reimbursePersonalExpense() { throw new Error('Not used'); },
    async listPersonalDebts() { return []; },
    async listBranchExpenses() {
      return [
        {
          id: 'e-1',
          branchId: 'b-1',
          responsibleId: 'u-emp1',
          approvedById: null,
          companyAccountId: null,
          amount: new Prisma.Decimal('25000'),
          currency: 'UZS',
          category: 'Taksi',
          source: 'EMPLOYEE_PERSONAL',
          paymentMethod: 'CASH',
          approvalStatus: 'PENDING',
          isPersonalDebt: true,
          reimbursedAt: null,
          note: null,
          expenseDate: new Date(),
        },
      ];
    },
  };

  const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
  const parcelRepo: ParcelRepository = {
    async findById() { return null; },
    async findByTrackingNumber() { return null; },
    async findCustomerById() { return null; },
    async createParcel() { throw new Error('Not used'); },
    async updateStatus() { throw new Error('Not used'); },
    async listHistory() { return []; },
    async listByBranch() {
      return [
        {
          id: 'pcl-stale',
          trackingNumber: 'UE-STALE-1',
          branchId: 'b-1',
          customerId: 'cust-1',
          customerName: 'Aziz',
          customerPhone: '+998901234567',
          arrivedAt: fiveDaysAgo,
          parcelAmount: new Prisma.Decimal('100000'),
          amountDue: new Prisma.Decimal('120000'),
          amountPaid: new Prisma.Decimal('0'),
          currency: 'UZS',
          paymentStatus: 'UNPAID',
          status: 'ARRIVED_AT_BRANCH',
          receivedById: 'u-emp1',
          deliveredById: null,
          deliveredAt: null,
          notes: null,
          createdAt: fiveDaysAgo,
        },
      ];
    },
    async listByCustomer() { return []; },
    async countByBranch() { return 1; },
  };

  const unconfiguredLlm: LlmClient = {
    isConfigured: () => false,
    async complete() {
      throw new Error('Should not be called');
    },
  };

  const reportService = new ReportService(reportRepo, new CashService(cashRepo));
  return { reportService, expenseRepo, parcelRepo, unconfiguredLlm };
}

describe('AI Modules (Read-Only, Grounded, RBAC)', () => {
  it('blocks EMPLOYEE from Finance AI, Director AI, and Alert AI', async () => {
    const { reportService, expenseRepo, parcelRepo, unconfiguredLlm } = makeAiTestDeps();
    const financeAi = new FinanceAiService(reportService, unconfiguredLlm);
    const directorAi = new DirectorAiService(reportService, unconfiguredLlm);
    const parcelAi = new ParcelAiService(parcelRepo);
    const alertAi = new AlertAiService(reportService, expenseRepo, parcelAi);

    await expect(financeAi.analyzeBranchFinance(emp1)).rejects.toThrow(/FORBIDDEN/);
    await expect(directorAi.ask(emp1, 'Bugun qancha pul tushdi?')).rejects.toThrow(/FORBIDDEN/);
    await expect(alertAi.checkAlerts(emp1)).rejects.toThrow(/FORBIDDEN/);
  });

  it('provides grounded Finance AI, Director AI, Parcel AI, and Alert AI findings without mutating DB', async () => {
    const { reportService, expenseRepo, parcelRepo, unconfiguredLlm } = makeAiTestDeps();
    const financeAi = new FinanceAiService(reportService, unconfiguredLlm);
    const directorAi = new DirectorAiService(reportService, unconfiguredLlm);
    const parcelAi = new ParcelAiService(parcelRepo);
    const alertAi = new AlertAiService(reportService, expenseRepo, parcelAi);

    const fin = await financeAi.analyzeBranchFinance(admin, 'DAILY');
    expect(fin.findings.some((f) => f.includes('Kamomad'))).toBe(true);
    expect(fin.findings.some((f) => f.includes('Click'))).toBe(true);

    const dir = await directorAi.ask(admin, 'Bugun qancha pul tushdi?');
    expect(dir.answer).toContain('300 000');

    const pcl = await parcelAi.analyzeParcels(admin, { staleDays: 3 });
    expect(pcl.staleParcels).toHaveLength(1);
    expect(pcl.unpaidParcels).toHaveLength(1);

    const alerts = await alertAi.checkAlerts(admin);
    expect(alerts.map((a) => a.code)).toEqual(
      expect.arrayContaining([
        'CASH_SHORTAGE',
        'UNAPPROVED_EXPENSES',
        'UNRECONCILED_CLICK',
        'STALE_PARCELS',
      ])
    );
  });

  it('extracts and validates Receipt OCR JSON without auto-saving', async () => {
    const mockLlm: LlmClient = {
      isConfigured: () => true,
      async complete() {
        return JSON.stringify({
          amount: '45000.00',
          date: '2026-12-24',
          merchant: 'Korzinka',
          receiptNumber: 'CHK-991',
        });
      },
    };

    const ocr = new ReceiptOcrService(mockLlm);
    const result = await ocr.extractFromImageUrl('https://example.com/receipt.jpg');

    expect(result).toEqual({
      amount: '45000.00',
      date: '2026-12-24',
      merchant: 'Korzinka',
      receiptNumber: 'CHK-991',
    });
  });

  it('extracts Parcel OCR fields and computes Tashkent scheduler time accurately', async () => {
    const mockLlm: LlmClient = {
      isConfigured: () => true,
      async complete() {
        return JSON.stringify({
          parcelCode: '1232402',
          trackingNumber: null,
          visibleAmount: 71000,
          hasDeliveryService: true,
        });
      },
    };

    const parcelOcr = new ParcelOcrService(mockLlm);
    const ocrResult = await parcelOcr.extractFromPhotoUrl('https://example.com/zakas.jpg');
    expect(ocrResult.parcelCode).toBe('1232402');
    expect(ocrResult.visibleAmount).toBe('71000');
    expect(ocrResult.hasDeliveryService).toBe(true);

    // 15:00 UTC == 20:00 Tashkent (UTC+5)
    const parts = getTashkentDateParts(new Date('2026-12-24T15:00:00.000Z'));
    expect(parts.dateKey).toBe('2026-12-24');
    expect(parts.hour).toBe(20);
  });
});
