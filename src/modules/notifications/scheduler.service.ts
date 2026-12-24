import { Api } from 'grammy';
import { PrismaClient } from '@prisma/client';
import { ReportService } from '../reports/report.service';
import { normalizeClosingDate } from '../../accounting/closing/daily-closing.service';
import { formatUzs } from '../../accounting/calculations/money';
import { getLogger } from '../../utils/logger';
import { AuthUser } from '../../types/bot';

export interface SchedulerDeps {
  prisma: PrismaClient;
  api: Api;
  reportService: ReportService;
  reminderHourTashkent?: number; // default 20 (20:00)
  summaryHourTashkent?: number; // default 21 (21:00)
}

export function getTashkentDateParts(now: Date = new Date()): {
  dateKey: string;
  hour: number;
} {
  const tashkentMs = now.getTime() + 5 * 60 * 60 * 1000;
  const t = new Date(tashkentMs);
  const dateKey = t.toISOString().slice(0, 10);
  const hour = t.getUTCHours();
  return { dateKey, hour };
}

export class DailyReminderScheduler {
  private timer: NodeJS.Timeout | null = null;
  private lastReminderDate: string | null = null;
  private lastSummaryDate: string | null = null;
  private readonly reminderHour: number;
  private readonly summaryHour: number;

  constructor(private readonly deps: SchedulerDeps) {
    this.reminderHour = deps.reminderHourTashkent ?? 20;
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
    const { dateKey, hour } = getTashkentDateParts(now);

    try {
      if (hour >= this.reminderHour && this.lastReminderDate !== dateKey) {
        this.lastReminderDate = dateKey;
        await this.sendUnclosedCashReminders(now);
      }

      if (hour >= this.summaryHour && this.lastSummaryDate !== dateKey) {
        this.lastSummaryDate = dateKey;
        await this.sendAdminDailySummaries(now);
      }
    } catch (err) {
      logger.error({ err }, 'DailyReminderScheduler tick error');
    }
  }

  async sendUnclosedCashReminders(now: Date = new Date()): Promise<number> {
    const today = normalizeClosingDate(new Date(now.getTime() + 5 * 60 * 60 * 1000));
    const employees = await this.deps.prisma.user.findMany({
      where: { isActive: true, role: { code: 'EMPLOYEE' } },
      include: { cashAccount: true },
    });

    const closings = await this.deps.prisma.dailyClosing.findMany({
      where: { closingDate: today },
      select: { employeeId: true },
    });
    const closedIds = new Set(closings.map((c) => c.employeeId));

    let sent = 0;
    for (const emp of employees) {
      if (closedIds.has(emp.id)) continue;
      try {
        await this.deps.api.sendMessage(
          emp.telegramId.toString(),
          `⏰ *Kun yakuni eslatmasi*\n\n` +
            `Bugungi kassangiz hali yopilmagan. Ishni yakunlash uchun *🕒 Kun yakuni* tugmasini bosib, sanalgan pulni kiriting.`,
          { parse_mode: 'Markdown' }
        );
        sent += 1;
      } catch {
        // Ignore blocked user or unreachable chat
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
          `🌙 *Kunlik avtomatik yakuniy hisobot (${adm.branch.name})*\n\n` +
            `• Naqd tushum: ${formatUzs(report.revenue.cashGross)}\n` +
            `• Click sof tushumi: ${formatUzs(report.click.netClickRevenue)}\n` +
            `• Xarajatlar: ${formatUzs(report.expenses.total)}\n` +
            `• Yopilgan kassalar: ${report.closings.submittedCount} ta\n` +
            `• Kamomad / Ortiqcha: ${formatUzs(report.closings.shortageTotal)} / ${formatUzs(report.closings.surplusTotal)}`,
          { parse_mode: 'Markdown' }
        );
        sent += 1;
      } catch {
        // Non-fatal
      }
    }
    return sent;
  }
}
