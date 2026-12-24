import { AuthUser } from '../../types/bot';
import { formatUzs, toDecimal, ZERO } from '../../accounting/calculations/money';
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
}
