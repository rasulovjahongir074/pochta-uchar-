import { Composer, InlineKeyboard, InputFile } from 'grammy';
import { BotContext } from '../../types/bot';
import { MENU_LABELS } from '../keyboards/main-menu';
import { BranchFinancialReport, ReportService } from '../../modules/reports/report.service';
import { formatUzs } from '../../accounting/calculations/money';

function formatReportText(report: BranchFinancialReport): string {
  const lines: string[] = [
    `📊 *${report.periodLabel}*\n`,
    `💰 *Tushumlar:*`,
    `• Naqd jami: ${formatUzs(report.revenue.cashGross)}`,
    `• Click (sof tushum): ${formatUzs(report.click.netClickRevenue)}`,
    `• Posilka COD (daromad emas): ${formatUzs(report.revenue.parcelCodTotal)}`,
    `• Filial xizmat daromadi: ${formatUzs(report.revenue.serviceIncomeTotal)}\n`,
    `🧾 *Xarajatlar:*`,
    `• Filial kassasidan: ${formatUzs(report.expenses.branchCashTotal)}`,
    `• Kompaniya hisobidan: ${formatUzs(report.expenses.companyAccountTotal)}`,
    `• Xodim shaxsiy qarzdorligi: ${formatUzs(report.expenses.personalDebtTotal)}\n`,
    `💵 *Kassa qoldiqlari:*`,
  ];

  for (const acc of report.cashAccounts) {
    lines.push(`• ${acc.name}: ${formatUzs(acc.expectedBalance)}`);
  }

  lines.push(
    `\n🕒 *Kunlik yopilishlar:*`,
    `• Yopilgan: ${report.closings.submittedCount}`,
    `• Kamomad: ${formatUzs(report.closings.shortageTotal)}`,
    `• Ortiqcha pul: ${formatUzs(report.closings.surplusTotal)}\n`,
    `📦 *Posilkalar:* jami ${report.parcels.total} (topshirilgan: ${report.parcels.delivered}, jarayonda: ${report.parcels.inBranchOrPending}, qaytarilgan: ${report.parcels.returned})`,
    `👤 *Mijozlar:* ${report.customers.totalCustomers} ta (davr tashriflari: ${report.customers.visitsInPeriod})`
  );

  if (report.employeeBreakdown.length > 0) {
    lines.push('\n👥 *Xodimlar kesimida:*');
    for (const emp of report.employeeBreakdown) {
      lines.push(
        `• *${emp.employeeName}*: Naqd ${formatUzs(emp.cashCollected)} | Click ${formatUzs(emp.clickCollected)} | Qoldiq ${formatUzs(emp.cashBalance)}`
      );
    }
  }

  return lines.join('\n');
}

export function createReportHandlers(reportService: ReportService): Composer<BotContext> {
  const composer = new Composer<BotContext>();

  const buildMenu = (isAdmin: boolean) => {
    const kb = new InlineKeyboard()
      .text('📅 Bugungi', 'rep:DAILY')
      .text('📆 Haftalik', 'rep:WEEKLY')
      .text('🗓 Oylik', 'rep:MONTHLY')
      .row()
      .text('📥 Bugungi CSV eksport', 'rep_csv:DAILY')
      .text('📥 Oylik CSV eksport', 'rep_csv:MONTHLY');
    if (isAdmin) {
      kb.row().text('📦 Zakaslar hisoboti (Bugun)', 'rep:ZAKAS_TODAY');
    }
    return kb;
  };

  composer.hears(MENU_LABELS.REPORTS, async (ctx) => {
    const user = ctx.authUser!;
    const report = await reportService.generateReport(user, 'DAILY');
    await ctx.reply(formatReportText(report), {
      parse_mode: 'Markdown',
      reply_markup: buildMenu(user.role === 'ADMIN'),
    });
  });

  composer.callbackQuery(/^rep:(DAILY|WEEKLY|MONTHLY)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = ctx.authUser!;
    const period = ctx.match[1] as 'DAILY' | 'WEEKLY' | 'MONTHLY';
    const report = await reportService.generateReport(user, period);
    await ctx.reply(formatReportText(report), {
      parse_mode: 'Markdown',
      reply_markup: buildMenu(user.role === 'ADMIN'),
    });
  });

  composer.callbackQuery(/^rep_csv:(DAILY|WEEKLY|MONTHLY)$/, async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'CSV tayyorlanmoqda...' });
    const user = ctx.authUser!;
    const period = ctx.match[1] as 'DAILY' | 'WEEKLY' | 'MONTHLY';
    const report = await reportService.generateReport(user, period);
    const csv = reportService.exportReportToCsv(report);
    const buffer = Buffer.from(csv, 'utf8');

    await ctx.replyWithDocument(
      new InputFile(buffer, `uchar-express-${period.toLowerCase()}.csv`),
      { caption: `📊 ${report.periodLabel} (CSV)` }
    );
  });

  return composer;
}
