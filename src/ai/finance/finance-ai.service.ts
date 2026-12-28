import { AuthUser } from '../../types/bot';
import { formatUzs, toDecimal, ZERO } from '../../accounting/calculations/money';
import { getDayRange } from '../../accounting/closing/daily-closing.service';
import { getPrismaClient } from '../../database/prisma';
import { ReportService } from '../../modules/reports/report.service';
import { LlmClient } from '../openai-client';

export interface FinanceAiReport {
  summaryText: string;
  findings: string[];
  usedLlm: boolean;
}

export class FinanceAiService {
  constructor(
    private readonly reportService: ReportService,
    private readonly llm: LlmClient
  ) {}

  async analyzeBranchFinance(
    actor: AuthUser,
    period: 'DAILY' | 'WEEKLY' | 'MONTHLY' = 'DAILY'
  ): Promise<FinanceAiReport> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Finance AI faqat administrator uchun.');
    }

    const report = await this.reportService.generateReport(actor, period);
    const findings: string[] = [];

    if (report.closings.shortageTotal.gt(ZERO)) {
      findings.push(
        `Kamomad aniqlandi: ${formatUzs(report.closings.shortageTotal)}. Kunlik yopilish izohlarini tekshiring.`
      );
    }
    if (report.closings.surplusTotal.gt(ZERO)) {
      findings.push(
        `Ortiqcha pul aniqlandi: ${formatUzs(report.closings.surplusTotal)}. Qaytim yoki kiritilmagan to‘lov bo‘lishi mumkin.`
      );
    }
    if (report.click.unreconciledCount > 0) {
      findings.push(
        `${report.click.unreconciledCount} ta Click operatsiyasi hali bank/Click hisoboti bilan solishtirilmagan.`
      );
    }
    if (report.expenses.personalDebtTotal.gt(ZERO)) {
      findings.push(
        `Xodimlarning shaxsiy mablag‘idan qilingan qoplanmagan xarajatlar: ${formatUzs(report.expenses.personalDebtTotal)}.`
      );
    }

    const totalRevenue = report.revenue.cashGross.plus(report.click.netClickRevenue);
    if (report.expenses.total.gt(totalRevenue) && report.expenses.total.gt(ZERO)) {
      findings.push('Diqqat: Davr xarajatlari umumiy tushumdan oshib ketgan.');
    }

    if (findings.length === 0) {
      findings.push('Moliyaviy tafovutlar yoki shubhali holatlar aniqlanmadi.');
    }

    const factsContext = {
      period: report.periodLabel,
      cashGross: report.revenue.cashGross.toFixed(2),
      clickNet: report.click.netClickRevenue.toFixed(2),
      parcelCodTotal: report.revenue.parcelCodTotal.toFixed(2),
      serviceIncome: report.revenue.serviceIncomeTotal.toFixed(2),
      expensesTotal: report.expenses.total.toFixed(2),
      personalDebt: report.expenses.personalDebtTotal.toFixed(2),
      shortageTotal: report.closings.shortageTotal.toFixed(2),
      surplusTotal: report.closings.surplusTotal.toFixed(2),
      unreconciledClickCount: report.click.unreconciledCount,
      findings,
    };

    if (!this.llm.isConfigured()) {
      return {
        summaryText:
          `📊 *Finance AI tahlili (${report.periodLabel})*\n\n` +
          findings.map((f) => `• ${f}`).join('\n'),
        findings,
        usedLlm: false,
      };
    }

    const aiText = await this.llm.complete([
      {
        role: 'system',
        content:
          'Sen UCHAR EXPRESS pochta filialining moliyaviy tahlilchisisan. ' +
          'Faqat berilgan JSON ma’lumotlarga asoslanib o‘zbek tilida qisqa, aniq tahlil va tavsiya ber. ' +
          'Hech qanday raqam o‘ylab topma va bazaga o‘zgartirish kiritishni taklif qilma.',
      },
      {
        role: 'user',
        content: `Quyidagi moliyaviy ko‘rsatkichlarni tahlil qil:\n${JSON.stringify(factsContext)}`,
      },
    ]);

    return {
      summaryText: aiText,
      findings,
      usedLlm: true,
    };
  }

  async investigateDiscrepancy(
    actor: AuthUser,
    date: Date = new Date()
  ): Promise<string> {
    const report = await this.reportService.generateReport(actor, 'DAILY', date);
    const { from, to } = getDayRange(date);

    let parcels: Array<{
      parcelCode: string;
      amountReceived: { toString(): string };
      paymentMethod: string;
      status: string;
      notes: string | null;
    }> = [];
    let expenses: Array<{
      category: string;
      amount: { toString(): string };
      approvalStatus: string;
      note: string | null;
    }> = [];
    let missingClickPhotos = 0;

    try {
      const prisma = getPrismaClient();
      const [pRows, eRows, missingClicks] = await Promise.all([
        prisma.parcelRecord.findMany({
          where: { branchId: actor.branchId, createdAt: { gte: from, lte: to } },
          select: {
            parcelCode: true,
            amountReceived: true,
            paymentMethod: true,
            status: true,
            notes: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        prisma.expense.findMany({
          where: { branchId: actor.branchId, expenseDate: { gte: from, lte: to } },
          select: {
            category: true,
            amount: true,
            approvalStatus: true,
            note: true,
          },
          orderBy: { expenseDate: 'desc' },
          take: 30,
        }),
        prisma.clickTransaction.count({
          where: {
            branchId: actor.branchId,
            occurredAt: { gte: from, lte: to },
            receiptFileId: null,
            status: { not: 'CANCELLED' },
          },
        }),
      ]);
      parcels = pRows;
      expenses = eRows;
      missingClickPhotos = missingClicks;
    } catch {
      // Non-fatal if DB query unavailable in unit tests
    }

    const clues: string[] = [];
    const shortage = report.closings.shortageTotal;
    const surplus = report.closings.surplusTotal;

    if (shortage.gt(ZERO)) {
      clues.push(`⚠️ Kamomad: ${formatUzs(shortage)}`);
      if (Number(shortage) % 25000 === 0) {
        clues.push(
          `💡 Kamomad 25 000 so‘mga karrali (${Number(shortage) / 25000} ta). ` +
            `Kuryer yetkazib berish (25 000) xarajati kiritilmagan yoki O‘zi olib ketdi zakasi to‘liq summada yozilgan bo‘lishi mumkin.`
        );
      }
    }
    if (surplus.gt(ZERO)) {
      clues.push(`ℹ️ Ortiqcha pul: ${formatUzs(surplus)}`);
    }

    const cancelledParcels = parcels.filter((p) => p.status === 'CANCELLED');
    if (cancelledParcels.length > 0) {
      clues.push(
        `↩️ Bugun bekor qilingan zakaslar (${cancelledParcels.length} ta): ` +
          cancelledParcels.map((p) => `#${p.parcelCode}`).join(', ')
      );
    }

    const selfPickups = parcels.filter(
      (p) => p.status !== 'CANCELLED' && p.notes?.includes('O‘zi olib ketdi')
    );
    if (selfPickups.length > 0) {
      clues.push(
        `🏃 O‘zi olib ketdi (${selfPickups.length} ta): ` +
          selfPickups.map((p) => `#${p.parcelCode} (${formatUzs(p.amountReceived.toString())})`).join(', ')
      );
    }

    const rejectedExpenses = expenses.filter((e) => e.approvalStatus === 'REJECTED');
    if (rejectedExpenses.length > 0) {
      clues.push(
        `🗑 Bekor qilingan xarajatlar (${rejectedExpenses.length} ta): ` +
          rejectedExpenses.map((e) => `${e.category} ${formatUzs(e.amount.toString())}`).join(', ')
      );
    }

    if (missingClickPhotos > 0) {
      clues.push(
        `📸 Cheki yuklanmagan Click to‘lovlari: ${missingClickPhotos} ta (mijoz Naqd o‘rniga Click qilgan bo‘lishi mumkin).`
      );
    }

    if (clues.length === 0) {
      clues.push('✅ Bugungi yopilishda kamomad/ortiqcha pul yoki shubhali tafovut topilmadi.');
    }

    if (!this.llm.isConfigured()) {
      return `🔍 *Kamomad / Tafovut tekshiruvi*\n\n${clues.map((c) => `• ${c}`).join('\n')}`;
    }

    const facts = {
      cashGross: report.revenue.cashGross.toFixed(2),
      clickNet: report.click.netClickRevenue.toFixed(2),
      expensesCash: report.expenses.branchCashTotal.toFixed(2),
      shortage: shortage.toFixed(2),
      surplus: surplus.toFixed(2),
      clues,
      parcelCount: parcels.length,
      expenseCount: expenses.length,
      missingClickPhotos,
    };

    try {
      const aiText = await this.llm.complete([
        {
          role: 'system',
          content:
            'Sen UCHAR EXPRESS pochta filialining kassa nazoratchisisan. ' +
            'Faqat berilgan JSON ma’lumotlarga tayanib, o‘zbek tilida kamomad yoki ortiqcha pul qayerdan kelib chiqqan bo‘lishi mumkinligini 3-5 ta qisqa punktda tushuntir. ' +
            'Hech qanday raqam o‘ylab topma.',
        },
        {
          role: 'user',
          content: `Bugungi kassa ma’lumotlarini tekshir:\n${JSON.stringify(facts)}`,
        },
      ]);
      return `🤖 *AI Kamomad Tekshiruvi*\n\n${aiText}`;
    } catch {
      return `🔍 *Kamomad / Tafovut tekshiruvi*\n\n${clues.map((c) => `• ${c}`).join('\n')}`;
    }
  }
}
