import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { ReportRepository, ReportService } from '../src/modules/reports/report.service';
import {
  buildMonthlyExcelBuffer,
  mapExpenseCategoryToExcelKey,
} from '../src/modules/reports/monthly-excel.service';
import { CashAccountDTO, CashRepository, CashService } from '../src/modules/cash/cash.service';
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

describe('Reports Module', () => {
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
  ];

  const cashRepo: CashRepository = {
    async findAccountById(id) {
      return accounts.find((a) => a.id === id) ?? null;
    },
    async findAccountByOwnerId(ownerId) {
      return accounts.find((a) => a.ownerId === ownerId) ?? null;
    },
    async findBranchMainAccount() {
      return accounts[0]!;
    },
    async listBranchAccounts() {
      return accounts;
    },
    async createAccount() {
      throw new Error('Not used');
    },
    async findTransactionByIdempotencyKey() {
      return null;
    },
    async createTransaction() {
      throw new Error('Not used');
    },
    async findTransferByRef() {
      return null;
    },
    async executeTransfer() {
      throw new Error('Not used');
    },
    async listConfirmedTransactions(accountId) {
      if (accountId === 'acc-emp1') {
        return [
          {
            id: 'tx-1',
            branchId: 'b-1',
            cashAccountId: 'acc-emp1',
            createdById: 'u-emp1',
            type: 'PARCEL_PAYMENT',
            source: 'PARCEL_COD',
            amount: new Prisma.Decimal('150000'),
            status: 'CONFIRMED',
            transferId: null,
            idempotencyKey: null,
            note: null,
            occurredAt: new Date(),
          },
        ];
      }
      return [];
    },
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
          amount: new Prisma.Decimal('150000'),
          currency: 'UZS',
          method: 'CASH',
          category: 'PARCEL_COD',
          status: 'CONFIRMED',
          idempotencyKey: null,
          note: null,
          paidAt: new Date(),
        },
        {
          id: 'p-2',
          branchId: 'b-1',
          parcelId: null,
          customerId: null,
          receivedById: 'u-emp2',
          amount: new Prisma.Decimal('40000'),
          currency: 'UZS',
          method: 'CLICK',
          category: 'DELIVERY_FEE',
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
          paymentId: 'p-2',
          externalTransId: null,
          amount: new Prisma.Decimal('40000'),
          status: 'CONFIRMED',
          isReconciled: true,
          reconciledAt: new Date(),
          note: null,
          occurredAt: new Date(),
        },
      ];
    },
    async listExpenses() {
      return [
        {
          id: 'e-1',
          branchId: 'b-1',
          responsibleId: 'u-emp1',
          approvedById: null,
          companyAccountId: null,
          amount: new Prisma.Decimal('20000'),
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
          cashRevenue: new Prisma.Decimal('150000'),
          clickRevenue: new Prisma.Decimal('0'),
          cashInflows: new Prisma.Decimal('0'),
          cashExpenses: new Prisma.Decimal('0'),
          transfersOut: new Prisma.Decimal('0'),
          refundsOut: new Prisma.Decimal('0'),
          parcelCodTotal: new Prisma.Decimal('150000'),
          serviceIncome: new Prisma.Decimal('0'),
          expectedBalance: new Prisma.Decimal('150000'),
          actualBalance: new Prisma.Decimal('145000'),
          shortageAmount: new Prisma.Decimal('5000'),
          surplusAmount: new Prisma.Decimal('0'),
          employeeNote: 'Qaytim',
          adminNote: null,
          status: 'SUBMITTED',
          reviewedAt: null,
        },
      ];
    },
    async getParcelCounts() {
      return { total: 10, inBranchOrPending: 4, delivered: 5, returned: 1 };
    },
    async getCustomerCounts() {
      return { totalCustomers: 8, visitsInPeriod: 3 };
    },
    async listEmployees() {
      return [
        { id: 'u-emp1', fullName: '1-Xodim' },
        { id: 'u-emp2', fullName: '2-Xodim' },
      ];
    },
  };

  it('generates full branch report for ADMIN and exports valid CSV', async () => {
    const service = new ReportService(reportRepo, new CashService(cashRepo));
    const report = await service.generateReport(admin, 'DAILY');

    expect(report.revenue.cashGross.toFixed(2)).toBe('150000.00');
    expect(report.click.netClickRevenue.toFixed(2)).toBe('40000.00');
    expect(report.revenue.parcelCodTotal.toFixed(2)).toBe('150000.00');
    expect(report.revenue.serviceIncomeTotal.toFixed(2)).toBe('40000.00');
    expect(report.expenses.personalDebtTotal.toFixed(2)).toBe('20000.00');
    expect(report.closings.shortageTotal.toFixed(2)).toBe('5000.00');
    expect(report.cashAccounts).toHaveLength(2);
    expect(report.employeeBreakdown).toHaveLength(2);

    const csv = service.exportReportToCsv(report);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Naqd tushum (jami)","150000.00"');
  });

  it('restricts EMPLOYEE report to their own activity and cash account', async () => {
    const service = new ReportService(reportRepo, new CashService(cashRepo));
    const report = await service.generateReport(emp1, 'WEEKLY');

    expect(report.periodLabel).toContain('Shaxsiy');
    expect(report.cashAccounts).toHaveLength(1);
    expect(report.cashAccounts[0]!.accountId).toBe('acc-emp1');
    expect(report.employeeBreakdown).toHaveLength(1);
    expect(report.employeeBreakdown[0]!.employeeId).toBe('u-emp1');
  });

  it('builds monthly .xlsx Excel buffer and maps expense categories accurately', async () => {
    expect(mapExpenseCategoryToExcelKey('Toshkent magistral')).toBe('toshkentMagistral');
    expect(mapExpenseCategoryToExcelKey('Viloyat magistral')).toBe('viloyatMagistral');
    expect(mapExpenseCategoryToExcelKey('Ichki magistral taksi')).toBe('ichkiMagistralTaksi');
    expect(mapExpenseCategoryToExcelKey('Yetkazib berish')).toBe('dostavka');
    expect(mapExpenseCategoryToExcelKey('Arenda')).toBe('arenda');
    expect(mapExpenseCategoryToExcelKey('Oylik')).toBe('oylik');

    const buf = await buildMonthlyExcelBuffer({
      title: 'Qarshi dekabr oyi hisoboti',
      days: Array.from({ length: 31 }, (_, i) => ({
        day: i + 1,
        toshkentMagistral: i === 0 ? 1000000 : 0,
        viloyatMagistral: i === 0 ? 150000 : 0,
        ichkiMagistralTaksi: i === 0 ? 20000 : 0,
        dostavka: i === 0 ? 25000 : 0,
        zakasSoni: i === 0 ? 1 : 0,
        prochiRasxod: 0,
        qoshimchaRasxod: 0,
        arenda: 0,
        oylik: 0,
        naqdTushum: i === 0 ? 500000 : 0,
        clickTushum: 0,
      })),
    });

    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.length).toBeGreaterThan(2000);
    // XLSX files are ZIP archives starting with PK (0x50 0x4B)
    expect(buf[0]).toBe(0x50);
    expect(buf[1]).toBe(0x4b);
  });
});
