import { AuthUser } from '../../types/bot';
import { formatUzs } from '../../accounting/calculations/money';
import { getDayRange } from '../../accounting/closing/daily-closing.service';
import { getPrismaClient } from '../../database/prisma';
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

    let bugungiZakaslar: Array<{
      id: string;
      summa: string;
      usul: string;
      holat: string;
      izoh: string | null;
    }> = [];
    let bugungiXarajatlar: Array<{
      turi: string;
      summa: string;
      holat: string;
      izoh: string | null;
    }> = [];

    try {
      const { from, to } = getDayRange(new Date());
      const prisma = getPrismaClient();
      const [pRows, eRows] = await Promise.all([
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
          take: 40,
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
      ]);
      bugungiZakaslar = pRows.map((p) => ({
        id: p.parcelCode,
        summa: p.amountReceived.toString(),
        usul: p.paymentMethod,
        holat: p.status,
        izoh: p.notes,
      }));
      bugungiXarajatlar = eRows.map((e) => ({
        turi: e.category,
        summa: e.amount.toString(),
        holat: e.approvalStatus,
        izoh: e.note,
      }));
    } catch {
      // Non-fatal if DB unavailable in unit tests
    }

    const groundedFacts = {
      bugun: {
        naqdTushum: daily.revenue.cashGross.toFixed(2),
        clickSofTushum: daily.click.netClickRevenue.toFixed(2),
        xarajatlar: daily.expenses.branchCashTotal.toFixed(2),
        kassadaBolishiKerak: daily.cashAccounts
          .reduce((s, a) => s + Number(a.expectedBalance), 0)
          .toFixed(2),
        kamomad: daily.closings.shortageTotal.toFixed(2),
        ortiqchaPul: daily.closings.surplusTotal.toFixed(2),
      },
      haftalik: {
        naqdTushum: weekly.revenue.cashGross.toFixed(2),
        clickSofTushum: weekly.click.netClickRevenue.toFixed(2),
        xarajatlar: weekly.expenses.total.toFixed(2),
      },
      bugungiZakaslar,
      bugungiXarajatlar,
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
          'Sen UCHAR EXPRESS pochta filialining aqlli kassa yordamchisisan. ' +
          'Foydalanuvchi oddiy tilda zakaslar, Click, naqd kassa, xarajatlar, chegirma yoki shafyorga berilgan pullar haqida so‘raydi. ' +
          'Faqat berilgan JSON ma’lumotlarga (bugungiZakaslar, bugungiXarajatlar, kassalar) asoslanib, ' +
          'JUDA SODDA o‘zbek tilida, aniq arifmetika bilan tushuntirib ber va qaysi zakasda xato bo‘lgan bo‘lishi mumkinligini ko‘rsat. ' +
          'Hech qachon raqam o‘ylab topma va bazani o‘zing o‘zgartiraman dema.',
      },
      {
        role: 'user',
        content: `Bazadagi ma’lumotlar:\n${JSON.stringify(groundedFacts)}\n\nSavol: ${cleanQuestion}`,
      },
    ]);

    return { answer, usedLlm: true };
  }
}
