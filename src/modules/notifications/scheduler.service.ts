import { Api, InlineKeyboard } from 'grammy';
import { PrismaClient } from '@prisma/client';
import { ReportService } from '../reports/report.service';
import {
  DailyClosingService,
  normalizeClosingDate,
} from '../../accounting/closing/daily-closing.service';
import { CashService } from '../cash/cash.service';
import { formatUzs } from '../../accounting/calculations/money';
import { getLogger } from '../../utils/logger';
import { sendDailyPhonesToArchiveGroup } from './group-archive.helper';
import { AuthUser } from '../../types/bot';

export interface SchedulerDeps {
  prisma: PrismaClient;
  api: Api;
  reportService: ReportService;
  dailyClosingService?: DailyClosingService;
  cashService?: CashService;
  autoCloseHourTashkent?: number; // default 20 (20:00)
  summaryHourTashkent?: number; // default 21 (21:00)
}

export function getTashkentDateParts(now: Date = new Date()): {
  dateKey: string;
  hour: number;
  minute: number;
} {
  const tashkentMs = now.getTime() + 5 * 60 * 60 * 1000;
  const t = new Date(tashkentMs);
  const dateKey = t.toISOString().slice(0, 10);
  const hour = t.getUTCHours();
  const minute = t.getUTCMinutes();
  return { dateKey, hour, minute };
}

export class DailyReminderScheduler {
  private timer: NodeJS.Timeout | null = null;
  private lastPreCloseReminderDate: string | null = null;
  private lastAutoCloseDate: string | null = null;
  private lastSummaryDate: string | null = null;
  private readonly autoCloseHour: number;
  private readonly summaryHour: number;

  constructor(private readonly deps: SchedulerDeps) {
    this.autoCloseHour = deps.autoCloseHourTashkent ?? 20;
    this.summaryHour = deps.summaryHourTashkent ?? 21;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, 60 * 1000);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(now: Date = new Date()): Promise<void> {
    const logger = getLogger();
    const { dateKey, hour, minute } = getTashkentDateParts(now);

    try {
      if (
        hour === this.autoCloseHour - 1 &&
        minute >= 45 &&
        this.lastPreCloseReminderDate !== dateKey
      ) {
        this.lastPreCloseReminderDate = dateKey;
        await this.sendPreCloseReminders(now);
      }

      if (hour >= this.autoCloseHour && this.lastAutoCloseDate !== dateKey) {
        this.lastAutoCloseDate = dateKey;
        await this.autoCloseUnclosedRegisters(now);
        await this.sendDailyPhonesToGroups(now);
      }

      if (hour >= this.summaryHour && this.lastSummaryDate !== dateKey) {
        this.lastSummaryDate = dateKey;
        await this.sendAdminDailySummaries(now);
      }
    } catch (err) {
      logger.error({ err }, 'DailyReminderScheduler tick error');
    }
  }

  /**
   * 19:45 da (kassa yopilishidan 15 daqiqa oldin) yopilmagan kassalarga eslatma yuboradi.
   */
  async sendPreCloseReminders(now: Date = new Date()): Promise<number> {
    const today = normalizeClosingDate(now);
    const activeUsers = await this.deps.prisma.user.findMany({
      where: { isActive: true },
      include: { cashAccount: true },
    });

    const closings = await this.deps.prisma.dailyClosing.findMany({
      where: { closingDate: today },
      select: { cashAccountId: true },
    });
    const closedAccountIds = new Set(closings.map((c) => c.cashAccountId));

    const missingClickByBranch = new Map<string, number>();
    const missingClicks = await this.deps.prisma.clickTransaction.groupBy({
      by: ['branchId'],
      where: { receiptFileId: null, status: { not: 'CANCELLED' } },
      _count: { _all: true },
    });
    for (const row of missingClicks) {
      missingClickByBranch.set(row.branchId, row._count._all);
    }

    let reminded = 0;
    for (const u of activeUsers) {
      if (!u.cashAccount || closedAccountIds.has(u.cashAccount.id)) continue;
      const missingClickCount = missingClickByBranch.get(u.branchId) ?? 0;
      const text =
        `⏰ *ESLATMA (19:45):* Kassa 15 daqiqadan keyin (20:00 da) avtomatik yopiladi!\n\n` +
        `• Iltimos, barcha xarajatlarni va tushumlarni kiritib qo‘ying.` +
        (missingClickCount > 0
          ? `\n• 📸 Rasmi yuklanmagan *${missingClickCount} ta* Click to‘lovi bor (💰 To‘lovlar → 📸 Rasmi yo‘q Click to‘lovlar).`
          : '');
      try {
        await this.deps.api.sendMessage(u.telegramId.toString(), text, {
          parse_mode: 'Markdown',
        });
        reminded += 1;
      } catch {
        // Ignore unreachable user
      }
    }
    return reminded;
  }

  /**
   * 20:00 da hali yopilmagan kassalarni avtomatik yopadi va Boshliqqa tasdiqlash uchun yuboradi.
   */
  async autoCloseUnclosedRegisters(now: Date = new Date()): Promise<number> {
    const today = normalizeClosingDate(now);
    const activeUsers = await this.deps.prisma.user.findMany({
      where: { isActive: true },
      include: { role: true, branch: true, cashAccount: true },
    });

    const closings = await this.deps.prisma.dailyClosing.findMany({
      where: { closingDate: today },
      select: { cashAccountId: true },
    });
    const closedAccountIds = new Set(closings.map((c) => c.cashAccountId));

    const admins = activeUsers.filter((u) => u.role.code === 'ADMIN');
    let closedCount = 0;

    for (const u of activeUsers) {
      if (!u.cashAccount || closedAccountIds.has(u.cashAccount.id)) continue;

      const actor: AuthUser = {
        id: u.id,
        telegramId: u.telegramId,
        fullName: u.fullName,
        username: u.username,
        phone: u.phone,
        role: u.role.code as 'ADMIN' | 'EMPLOYEE',
        branchId: u.branchId,
        branchName: u.branch.name,
        isActive: u.isActive,
      };

      if (!this.deps.dailyClosingService) continue;

      try {
        const preview = await this.deps.dailyClosingService.previewClosing(
          actor,
          u.cashAccount.id,
          now
        );
        const closing = await this.deps.dailyClosingService.submitClosing(actor, {
          cashAccountId: u.cashAccount.id,
          actualBalance: preview.expectedBalance,
          employeeNote: '20:00 avtomatik yopilish',
          date: now,
        });
        closedAccountIds.add(u.cashAccount.id);
        closedCount += 1;

        const reportLines = [
          `💰 KASSADA BO‘LISHI KERAK: ${formatUzs(closing.expectedBalance)}`,
          `🕗 20:00 AVTOMATIK KUN YAKUNI (${closing.closingDate.toISOString().slice(0, 10)})`,
          `👤 Xodim: ${u.fullName}`,
          ...(closing.openingBalance.gt(0)
            ? [`• Boshlang‘ich: ${formatUzs(closing.openingBalance)}`]
            : []),
          `• ➕ Naqd tushum: ${formatUzs(closing.cashRevenue.minus(closing.refundsOut))}`,
          ...(closing.cashInflows.gt(0) ? [`• ➕ Kirimlar: ${formatUzs(closing.cashInflows)}`] : []),
          ...(closing.cashExpenses.gt(0)
            ? [`• ➖ Xarajatlar: ${formatUzs(closing.cashExpenses)}`]
            : []),
          ...(closing.transfersOut.gt(0)
            ? [`• ➖ O‘tkazmalar: ${formatUzs(closing.transfersOut)}`]
            : []),
          `• 💳 Click (kompaniya hisobi): ${formatUzs(closing.clickRevenue)}`,
        ];
        const reportText = reportLines.join('\n');

        try {
          await this.deps.api.sendMessage(u.telegramId.toString(), reportText);
        } catch {
          // Ignore if unreachable
        }

        const reviewKb = new InlineKeyboard()
          .text('✅ Qabul qildim', `close_rev:APPROVED:${closing.id}`)
          .text('❌ Rad etish', `close_rev:REJECTED:${closing.id}`);

        for (const adm of admins) {
          if (adm.branchId !== u.branchId || adm.telegramId === u.telegramId) continue;
          try {
            await this.deps.api.sendMessage(adm.telegramId.toString(), reportText, {
              reply_markup: reviewKb,
            });
          } catch {
            // Ignore if unreachable
          }
        }
      } catch {
        // Skip if already closed or error
      }
    }

    return closedCount;
  }

  async sendDailyPhonesToGroups(now: Date = new Date()): Promise<number> {
    const branches = await this.deps.prisma.branch.findMany({
      where: { isActive: true, archiveGroupId: { not: null } },
      select: { id: true },
    });
    let sent = 0;
    for (const b of branches) {
      try {
        const res = await sendDailyPhonesToArchiveGroup({
          api: this.deps.api,
          branchId: b.id,
          date: now,
        });
        if (res.sent) sent += 1;
      } catch {
        // Non-fatal
      }
    }
    return sent;
  }

  async sendAdminDailySummaries(now: Date = new Date()): Promise<number> {
    const admins = await this.deps.prisma.user.findMany({
      where: { isActive: true, role: { code: 'ADMIN' } },
      include: { branch: true },
    });

    let sent = 0;
    for (const adm of admins) {
      try {
        const actor: AuthUser = {
          id: adm.id,
          telegramId: adm.telegramId,
          fullName: adm.fullName,
          username: adm.username,
          phone: adm.phone,
          role: 'ADMIN',
          branchId: adm.branchId,
          branchName: adm.branch.name,
          isActive: adm.isActive,
        };
        const report = await this.deps.reportService.generateReport(actor, 'DAILY', now);
        await this.deps.api.sendMessage(
          adm.telegramId.toString(),
          `🌙 Kunlik avtomatik yakuniy hisobot (${adm.branch.name})\n\n` +
            `• Naqd tushum: ${formatUzs(report.revenue.cashGross)}\n` +
            `• Click sof tushumi: ${formatUzs(report.click.netClickRevenue)}\n` +
            `• Xarajatlar: ${formatUzs(report.expenses.total)}\n` +
            `• Yopilgan kassalar: ${report.closings.submittedCount} ta\n` +
            `• Kamomad / Ortiqcha: ${formatUzs(report.closings.shortageTotal)} / ${formatUzs(report.closings.surplusTotal)}`
        );
        sent += 1;
      } catch {
        // Non-fatal
      }
    }
    return sent;
  }
}
