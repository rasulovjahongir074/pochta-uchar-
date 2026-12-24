import { AuthUser } from '../../types/bot';
import { formatUzs } from '../../accounting/calculations/money';
import { ReportService } from '../../modules/reports/report.service';
import { LlmClient } from '../openai-client';

export interface DirectorAnswer {
  answer: string;
  usedLlm: boolean;
}

export class DirectorAiService {
  constructor(
    private readonly reportService: ReportService,
    private readonly llm: LlmClient
  ) {}

  async ask(actor: AuthUser, question: string): Promise<DirectorAnswer> {
    if (actor.role !== 'ADMIN') {
      throw new Error('FORBIDDEN: Director AI faqat administrator uchun.');
    }

    const cleanQuestion = question.trim();
    if (!cleanQuestion) {
      throw new Error('INVALID_INPUT: Savol bo‘sh bo‘lishi mumkin emas.');
    }

    const [daily, weekly] = await Promise.all([
      this.reportService.generateReport(actor, 'DAILY'),
      this.reportService.generateReport(actor, 'WEEKLY'),
    ]);

    const groundedFacts = {
      bugun: {
        naqdTushum: daily.revenue.cashGross.toFixed(2),
        clickSofTushum: daily.click.netClickRevenue.toFixed(2),
        posilkaCod: daily.revenue.parcelCodTotal.toFixed(2),
        xizmatDaromadi: daily.revenue.serviceIncomeTotal.toFixed(2),
        xarajatlar: daily.expenses.total.toFixed(2),
        kamomad: daily.closings.shortageTotal.toFixed(2),
        ortiqchaPul: daily.closings.surplusTotal.toFixed(2),
      },
      haftalik: {
        naqdTushum: weekly.revenue.cashGross.toFixed(2),
        clickSofTushum: weekly.click.netClickRevenue.toFixed(2),
        xizmatDaromadi: weekly.revenue.serviceIncomeTotal.toFixed(2),
        xarajatlar: weekly.expenses.total.toFixed(2),
      },
      posilkalar: daily.parcels,
      mijozlar: daily.customers,
      kassalar: daily.cashAccounts.map((a) => ({
        nomi: a.name,
        qoldiq: a.expectedBalance.toFixed(2),
      })),
      xodimlar: daily.employeeBreakdown.map((e) => ({
        ism: e.employeeName,
        naqd: e.cashCollected.toFixed(2),
        click: e.clickCollected.toFixed(2),
        qoldiq: e.cashBalance.toFixed(2),
      })),
    };

    if (!this.llm.isConfigured()) {
      return {
        answer:
          `🤖 *Director AI (Ma’lumotlar bazasidan):*\n\n` +
          `• Bugungi naqd tushum: ${formatUzs(daily.revenue.cashGross)}\n` +
          `• Bugungi Click tushumi: ${formatUzs(daily.click.netClickRevenue)}\n` +
          `• Bugungi xarajatlar: ${formatUzs(daily.expenses.total)}\n` +
          `• Kamomad / Ortiqcha: ${formatUzs(daily.closings.shortageTotal)} / ${formatUzs(daily.closings.surplusTotal)}\n` +
          `• Topshirilmagan posilkalar: ${daily.parcels.inBranchOrPending} ta`,
        usedLlm: false,
      };
    }

    const answer = await this.llm.complete([
      {
        role: 'system',
        content:
          'Sen UCHAR EXPRESS rahbarining AI yordamchisisan. ' +
          'Faqat berilgan bazadagi haqiqiy raqamlar asosida o‘zbek tilida javob ber. ' +
          'Agar savolga javob berilgan ma’lumotlarda bo‘lmasa, buni ochiq ayt. Hech qachon taxmin qilma.',
      },
      {
        role: 'user',
        content: `Bazadagi ma’lumotlar:\n${JSON.stringify(groundedFacts)}\n\nSavol: ${cleanQuestion}`,
      },
    ]);

    return { answer, usedLlm: true };
  }
}
