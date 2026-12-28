import { Prisma } from '@prisma/client';
import { AuthUser } from '../../types/bot';
import { ZERO, toDecimal } from '../../accounting/calculations/money';
import {
  RevenueBreakdown,
  calculateRevenueBreakdown,
} from '../../accounting/calculations/cash-balance';
import {
  ClickReconciliationSummary,
  summarizeClickTransactions,
} from '../../accounting/reconciliation/click-reconciliation';
import { CashService } from '../cash/cash.service';
import { PaymentDTO, ClickTransactionDTO } from '../payments/payment.service';
import { ExpenseDTO } from '../expenses/expense.service';
import { DailyClosingDTO } from '../../accounting/closing/daily-closing.service';

export interface EmployeeActivityReport {
  employeeId: string;
  employeeName: string;
  cashCollected: Prisma.Decimal;
  clickCollected: Prisma.Decimal;
  expenseTotal: Prisma.Decimal;
  personalDebtTotal: Prisma.Decimal;
  cashBalance: Prisma.Decimal;
}

export interface BranchFinancialReport {
  periodLabel: string;
  from: Date;
  to: Date;
  revenue: RevenueBreakdown;
  click: ClickReconciliationSummary;
  expenses: {
    branchCashTotal: Prisma.Decimal;
    companyAccountTotal: Prisma.Decimal;
    personalDebtTotal: Prisma.Decimal;
    total: Prisma.Decimal;
  };
  closings: {
    submittedCount: number;
    shortageTotal: Prisma.Decimal;
    surplusTotal: Prisma.Decimal;
  };
  parcels: {
    total: number;
    inBranchOrPending: number;
    delivered: number;
    returned: number;
  };
  customers: {
    totalCustomers: number;
    visitsInPeriod: number;
  };
  cashAccounts: Array<{
    accountId: string;
    name: string;
    type: string;
    expectedBalance: Prisma.Decimal;
  }>;
  employeeBreakdown: EmployeeActivityReport[];
}

export interface ReportRepository {
  listPayments(branchId: string, from: Date, to: Date): Promise<PaymentDTO[]>;
  listClickTransactions(branchId: string, from: Date, to: Date): Promise<ClickTransactionDTO[]>;
  listExpenses(branchId: string, from: Date, to: Date): Promise<ExpenseDTO[]>;
  listDailyClosings(branchId: string, from: Date, to: Date): Promise<DailyClosingDTO[]>;
  getParcelCounts(branchId: string): Promise<{
    total: number;
    inBranchOrPending: number;
    delivered: number;
    returned: number;
  }>;
  getCustomerCounts(branchId: string, from: Date, to: Date): Promise<{
    totalCustomers: number;
    visitsInPeriod: number;
  }>;
  listEmployees(branchId: string): Promise<Array<{ id: string; fullName: string }>>;
}

import { getDayRange } from '../../accounting/closing/daily-closing.service';

export function getPeriodRange(
  period: 'DAILY' | 'WEEKLY' | 'MONTHLY',
  now: Date = new Date()
): { from: Date; to: Date; label: string } {
  if (period === 'DAILY') {
    const { from, to } = getDayRange(now);
    return { from, to, label: 'Bugungi hisobot' };
  }

  const { to } = getDayRange(now);

  if (period === 'WEEKLY') {
    const sevenDaysAgo = new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000);
    const { from } = getDayRange(sevenDaysAgo);
    return { from, to, label: 'Haftalik hisobot (7 kun)' };
  }

  const t = new Date(now.getTime() + 5 * 60 * 60 * 1000);
  const monthStartUtc = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 1);
  const from = new Date(monthStartUtc - 5 * 60 * 60 * 1000);
  return { from, to, label: 'Oylik hisobot' };
}

export class ReportService {
  constructor(
    private readonly repo: ReportRepository,
    private readonly cashService: CashService
  ) {}

  async generateReport(
    actor: AuthUser,
    period: 'DAILY' | 'WEEKLY' | 'MONTHLY',
    now: Date = new Date()
  ): Promise<BranchFinancialReport> {
    const { from, to, label } = getPeriodRange(period, now);

    const [
      allPayments,
      allClick,
      allExpenses,
      allClosings,
      parcels,
      customers,
      employees,
      accessibleAccounts,
    ] = await Promise.all([
      this.repo.listPayments(actor.branchId, from, to),
      this.repo.listClickTransactions(actor.branchId, from, to),
      this.repo.listExpenses(actor.branchId, from, to),
      this.repo.listDailyClosings(actor.branchId, from, to),
      this.repo.getParcelCounts(actor.branchId),
      this.repo.getCustomerCounts(actor.branchId, from, to),
      this.repo.listEmployees(actor.branchId),
      this.cashService.listAccessibleAccounts(actor),
    ]);

    const isAdmin = actor.role === 'ADMIN';
    const payments = isAdmin
      ? allPayments
      : allPayments.filter((p) => p.receivedById === actor.id);
    const expenses = isAdmin
      ? allExpenses
      : allExpenses.filter((e) => e.responsibleId === actor.id);
    const closings = isAdmin
      ? allClosings
      : allClosings.filter((c) => c.employeeId === actor.id);

    const revenue = calculateRevenueBreakdown(payments);
    const click = isAdmin
      ? summarizeClickTransactions(allClick)
      : summarizeClickTransactions([]);

    let branchCashTotal = ZERO;
    let companyAccountTotal = ZERO;
    let personalDebtTotal = ZERO;

    for (const e of expenses) {
      if (e.approvalStatus === 'REJECTED') continue;
      const amt = toDecimal(e.amount);
      if (e.source === 'BRANCH_CASH') branchCashTotal = branchCashTotal.plus(amt);
      else if (e.source === 'COMPANY_ACCOUNT') companyAccountTotal = companyAccountTotal.plus(amt);
      if (e.isPersonalDebt) personalDebtTotal = personalDebtTotal.plus(amt);
    }

    let shortageTotal = ZERO;
    let surplusTotal = ZERO;
    for (const c of closings) {
      shortageTotal = shortageTotal.plus(toDecimal(c.shortageAmount));
      surplusTotal = surplusTotal.plus(toDecimal(c.surplusAmount));
    }

    const cashAccounts: BranchFinancialReport['cashAccounts'] = [];
    const cashRange = period === 'DAILY' ? { from, to } : undefined;
    for (const acc of accessibleAccounts) {
      const { balance } = await this.cashService.getAccountBalanceSummary(
        actor,
        acc.id,
        cashRange
      );
      cashAccounts.push({
        accountId: acc.id,
        name: acc.name,
        type: acc.type,
        expectedBalance: balance.expectedBalance,
      });
    }

    const targetEmployees = isAdmin
      ? employees
      : employees.filter((e) => e.id === actor.id);

    const employeeBreakdown: EmployeeActivityReport[] = targetEmployees.map((emp) => {
      const empPayments = allPayments.filter(
        (p) =>
          p.receivedById === emp.id &&
          p.status !== 'CANCELLED' &&
          p.status !== 'REFUNDED'
      );
      const empExpenses = allExpenses.filter(
        (e) => e.responsibleId === emp.id && e.approvalStatus !== 'REJECTED'
      );

      const cashCollected = empPayments
        .filter((p) => p.method === 'CASH')
        .reduce((s, p) => s.plus(toDecimal(p.amount)), ZERO);
      const clickCollected = empPayments
        .filter((p) => p.method === 'CLICK')
        .reduce((s, p) => s.plus(toDecimal(p.amount)), ZERO);
      const expenseTotal = empExpenses.reduce((s, e) => s.plus(toDecimal(e.amount)), ZERO);
      const empDebt = empExpenses
        .filter((e) => e.isPersonalDebt)
        .reduce((s, e) => s.plus(toDecimal(e.amount)), ZERO);

      const acc = cashAccounts.find((a) => a.name.startsWith(emp.fullName));
      return {
        employeeId: emp.id,
        employeeName: emp.fullName,
        cashCollected,
        clickCollected,
        expenseTotal,
        personalDebtTotal: empDebt,
        cashBalance: acc?.expectedBalance ?? ZERO,
      };
    });

    return {
      periodLabel: isAdmin ? label : `${label} (Shaxsiy)`,
      from,
      to,
      revenue,
      click,
      expenses: {
        branchCashTotal,
        companyAccountTotal,
        personalDebtTotal,
        total: branchCashTotal.plus(companyAccountTotal).plus(personalDebtTotal),
      },
      closings: {
        submittedCount: closings.length,
        shortageTotal,
        surplusTotal,
      },
      parcels,
      customers,
      cashAccounts,
      employeeBreakdown,
    };
  }

  exportReportToCsv(report: BranchFinancialReport): string {
    const formatTashkentDate = (d: Date) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(d);
    const fromStr = formatTashkentDate(report.from);
    const toStr = formatTashkentDate(report.to);
    const dateLabel = fromStr === toStr ? toStr : `${fromStr} — ${toStr}`;

    const rows: string[][] = [
      ['Hisobot', report.periodLabel],
      ['Sana', dateLabel],
      ['Naqd tushum (jami)', report.revenue.cashGross.toFixed(2)],
      ['Click tushum (sof)', report.click.netClickRevenue.toFixed(2)],
      ['Filial kassa xarajatlari', report.expenses.branchCashTotal.toFixed(2)],
      ['Xodim shaxsiy qarzdorligi', report.expenses.personalDebtTotal.toFixed(2)],
      ['Kamomad jami', report.closings.shortageTotal.toFixed(2)],
      ['Ortiqcha pul jami', report.closings.surplusTotal.toFixed(2)],
    ];

    if (report.cashAccounts.length > 0) {
      rows.push(['', '']);
      rows.push(['Kassa qoldiqlari', 'Summa']);
      for (const acc of report.cashAccounts) {
        rows.push([acc.name, acc.expectedBalance.toFixed(2)]);
      }
    }

    if (report.employeeBreakdown.length > 0) {
      rows.push(['', '']);
      rows.push(['Xodimlar', 'Naqd / Click / Xarajat / Qoldiq']);
      for (const emp of report.employeeBreakdown) {
        rows.push([
          emp.employeeName,
          `Naqd: ${emp.cashCollected.toFixed(2)} | Click: ${emp.clickCollected.toFixed(2)} | Xarajat: ${emp.expenseTotal.toFixed(2)} | Qoldiq: ${emp.cashBalance.toFixed(2)}`,
        ]);
      }
    }

    const csv = rows
      .map((r) => r.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(','))
      .join('\n');

    return `\uFEFF${csv}`;
  }
}
