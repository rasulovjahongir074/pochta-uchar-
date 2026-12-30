import { Composer, InlineKeyboard, InputFile } from 'grammy';
import { BotContext } from '../../types/bot';
import { MENU_LABELS } from '../keyboards/main-menu';
import { BranchFinancialReport, ReportService } from '../../modules/reports/report.service';
import { generateMonthlyExcelForBranch } from '../../modules/reports/monthly-excel.service';
import { sendDailyPhonesToArchiveGroup } from '../../modules/notifications/group-archive.helper';
import { getPrismaClient } from '../../database/prisma';
import { formatUzs, ZERO } from '../../accounting/calculations/money';

function formatReportText(report: BranchFinancialReport): string {
  const totalCash = report.cashAccounts.reduce((s, a) => s.plus(a.expectedBalance), ZERO);
  const lines: string[] = [
    `📊 *${report.periodLabel}*`,
    `💰 *KASSADA BO‘LISHI KERAK: ${formatUzs(totalCash)}*\n`,
    `💵 *Tushumlar:*`,
    `• Naqd jami: ${formatUzs(report.revenue.cashGross)}`,
    `• Click (sof tushum): ${formatUzs(report.click.netClickRevenue)}\n`,
    `🧾 *Xarajatlar:*`,
    `• Filial kassasidan: ${formatUzs(report.expenses.branchCashTotal)}`,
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
    `• Ortiqcha pul: ${formatUzs(report.closings.surplusTotal)}`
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
      .text('📥 Oylik Excel (.xlsx)', 'rep_xlsx');
    if (isAdmin) {
      kb.row()
        .text('📦 Zakaslar hisoboti (Bugun)', 'rep:ZAKAS_TODAY')
        .row()
        .text('📞 Telefonlarni guruhga yuborish', 'rep_phones_group');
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

  composer.callbackQuery('rep_xlsx', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'Excel tayyorlanmoqda...' });
    const user = ctx.authUser!;
    const { buffer, filename, title } = await generateMonthlyExcelForBranch({
      prisma: getPrismaClient(),
      branchId: user.branchId,
      branchName: user.branchName,
    });
    await ctx.replyWithDocument(new InputFile(buffer, filename), {
      caption: `📊 *${title}*`,
      parse_mode: 'Markdown',
    });
  });

  composer.callbackQuery('rep_phones_group', async (ctx) => {
    await ctx.answerCallbackQuery();
    const user = ctx.authUser!;
    try {
      const res = await sendDailyPhonesToArchiveGroup({
        api: ctx.api,
        branchId: user.branchId,
      });
      if (!res.sent) {
        await ctx.reply(`ℹ️ ${res.reason ?? 'Yuborilmadi.'}`);
        return;
      }
      await ctx.reply(`✅ Bugungi *${res.count} ta* telefon raqam arxiv guruhga yuborildi!`, {
        parse_mode: 'Markdown',
      });
    } catch (err) {
      await ctx.reply(`❌ Xatolik: ${err instanceof Error ? err.message : 'Yuborib bo‘lmadi'}`);
    }
  });

  composer.command('telefonlar', async (ctx) => {
    const user = ctx.authUser!;
    try {
      const res = await sendDailyPhonesToArchiveGroup({
        api: ctx.api,
        branchId: user.branchId,
      });
      if (!res.sent) {
        await ctx.reply(`ℹ️ ${res.reason ?? 'Yuborilmadi.'}`);
        return;
      }
      await ctx.reply(`✅ Bugungi *${res.count} ta* telefon raqam arxiv guruhga yuborildi!`, {
        parse_mode: 'Markdown',
      });
    } catch (err) {
      await ctx.reply(`❌ Xatolik: ${err instanceof Error ? err.message : 'Yuborib bo‘lmadi'}`);
    }
  });

  return composer;
}
