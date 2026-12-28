import { webhookCallback } from 'grammy';
import { getEnv } from './config/env';
import { getLogger } from './utils/logger';
import { checkDatabaseHealth, disconnectPrisma, getPrismaClient } from './database/prisma';
import { PrismaUserRepository } from './modules/users/prisma-user.repository';
import { UserService } from './modules/users/user.service';
import { PrismaCashRepository } from './modules/cash/prisma-cash.repository';
import { CashService } from './modules/cash/cash.service';
import { PrismaPaymentRepository } from './modules/payments/prisma-payment.repository';
import { PaymentService } from './modules/payments/payment.service';
import { PrismaExpenseRepository } from './modules/expenses/prisma-expense.repository';
import { ExpenseService } from './modules/expenses/expense.service';
import { PrismaDebtRepository } from './modules/debts/prisma-debt.repository';
import { DebtService } from './modules/debts/debt.service';
import { PrismaDailyClosingRepository } from './accounting/closing/prisma-daily-closing.repository';
import { DailyClosingService } from './accounting/closing/daily-closing.service';
import { PrismaCustomerRepository } from './modules/customers/prisma-customer.repository';
import { CustomerService } from './modules/customers/customer.service';
import { PrismaParcelRepository } from './modules/parcels/prisma-parcel.repository';
import { ParcelService } from './modules/parcels/parcel.service';
import { PrismaParcelRecordRepository } from './modules/parcel-records/prisma-parcel-record.repository';
import { ParcelRecordService } from './modules/parcel-records/parcel-record.service';
import { AuditService } from './modules/users/audit.service';
import { PrismaAuditRepository } from './modules/users/prisma-audit.repository';
import { PrismaReportRepository } from './modules/reports/prisma-report.repository';
import { ReportService } from './modules/reports/report.service';
import { OpenAiClient } from './ai/openai-client';
import { FinanceAiService } from './ai/finance/finance-ai.service';
import { DirectorAiService } from './ai/director/director-ai.service';
import { ParcelAiService } from './ai/parcel/parcel-ai.service';
import { AlertAiService } from './ai/alerts/alert-ai.service';
import { ParcelOcrService } from './ai/receipt/parcel-ocr.service';
import { DailyReminderScheduler } from './modules/notifications/scheduler.service';
import { createBot } from './bot/create-bot';
import { createAppServer } from './server/health';

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const logger = getLogger();

  logger.info({ nodeEnv: env.NODE_ENV, port: env.PORT }, 'Starting UCHAR EXPRESS AI...');

  const prisma = getPrismaClient();
  const dbHealthy = await checkDatabaseHealth(prisma);
  if (!dbHealthy) {
    logger.warn('Database is not reachable at startup; health endpoint will report degraded.');
  }

  const parcelRepo = new PrismaParcelRepository(prisma);
  const expenseRepo = new PrismaExpenseRepository(prisma);
  const debtRepo = new PrismaDebtRepository(prisma);
  const paymentRepo = new PrismaPaymentRepository(prisma);
  const userService = new UserService(new PrismaUserRepository(prisma));
  const cashService = new CashService(new PrismaCashRepository(prisma));
  const paymentService = new PaymentService(paymentRepo);
  const expenseService = new ExpenseService(expenseRepo);
  const debtService = new DebtService(debtRepo, expenseService, cashService);
  const dailyClosingRepo = new PrismaDailyClosingRepository(prisma);
  const dailyClosingService = new DailyClosingService(
    dailyClosingRepo,
    cashService
  );
  const customerService = new CustomerService(new PrismaCustomerRepository(prisma));
  const parcelService = new ParcelService(parcelRepo, paymentService);
  const auditService = new AuditService(new PrismaAuditRepository(prisma));
  const parcelRecordService = new ParcelRecordService(
    new PrismaParcelRecordRepository(prisma),
    paymentService,
    auditService
  );
  const reportService = new ReportService(
    new PrismaReportRepository(prisma),
    cashService
  );

  const llmClient = new OpenAiClient(
    env.OPENAI_API_KEY,
    env.OPENAI_MODEL,
    env.OPENAI_BASE_URL
  );
  const financeAi = new FinanceAiService(reportService, llmClient);
  const directorAi = new DirectorAiService(reportService, llmClient);
  const parcelAi = new ParcelAiService(parcelRepo);
  const alertAi = new AlertAiService(reportService, expenseRepo, parcelAi);
  const parcelOcr = new ParcelOcrService(llmClient);

  const bot = createBot({
    token: env.BOT_TOKEN,
    userService,
    cashService,
    paymentService,
    expenseService,
    dailyClosingService,
    debtService,
    customerService,
    parcelService,
    parcelRecordService,
    reportService,
    financeAi,
    directorAi,
    parcelAi,
    alertAi,
    parcelOcr: {
      parcelOcr,
      botToken: env.BOT_TOKEN,
      isConfigured: () => llmClient.isConfigured(),
    },
    rateLimitMax: env.RATE_LIMIT_MAX,
    rateLimitWindowMs: env.RATE_LIMIT_WINDOW_MS,
  });

  const webhookBaseUrl = (
    process.env.WEBHOOK_URL ||
    process.env.RENDER_EXTERNAL_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');

  const appServer = createAppServer({
    checkDb: () => checkDatabaseHealth(prisma),
    botToken: env.BOT_TOKEN,
    adminWebPassword: env.ADMIN_WEB_PASSWORD,
    sessionSecret: env.SESSION_SECRET,
    branchId: 'default',
    branchName: env.DEFAULT_BRANCH_NAME,
    adminUserFallback: async () => {
      const adminId = env.ADMIN_TELEGRAM_IDS[0];
      if (adminId) {
        const u = await userService.authenticateByTelegramId(adminId);
        if (u) return u;
      }
      const firstAdmin = await prisma.user.findFirst({
        where: { isActive: true, role: { code: 'ADMIN' } },
        include: { role: true, branch: true },
      });
      if (!firstAdmin) return null;
      return {
        id: firstAdmin.id,
        telegramId: firstAdmin.telegramId,
        fullName: firstAdmin.fullName,
        username: firstAdmin.username,
        phone: firstAdmin.phone,
        role: 'ADMIN',
        branchId: firstAdmin.branchId,
        branchName: firstAdmin.branch.name,
        isActive: firstAdmin.isActive,
      };
    },
    reportService,
    parcelRecordService,
    userService,
    cashService,
    expenseService,
    expenseRepo,
    debtRepo,
    paymentRepo,
    dailyClosingService,
    dailyClosingRepo,
    financeAi,
    directorAi,
    alertAi,
    telegramWebhookHandler: webhookBaseUrl
      ? webhookCallback(bot, 'http', { timeoutMilliseconds: 25_000 })
      : undefined,
  });

  appServer.listen(env.PORT, () => {
    logger.info({ port: env.PORT }, 'Web dashboard & health server listening');
  });

  const scheduler = new DailyReminderScheduler({
    prisma,
    api: bot.api,
    reportService,
    dailyClosingService,
    cashService,
  });
  scheduler.start();

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down gracefully...');
    scheduler.stop();
    if (!webhookBaseUrl) {
      await bot.stop();
    }
    appServer.close();
    await disconnectPrisma();
    process.exit(0);
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  if (webhookBaseUrl) {
    const webhookUrl = `${webhookBaseUrl}/telegram-webhook`;
    await bot.api.setWebhook(webhookUrl, {
      allowed_updates: ['message', 'callback_query', 'my_chat_member'],
    });
    logger.info({ webhookUrl }, 'Telegram bot started in webhook mode');
    return;
  }

  await bot.api.deleteWebhook({ drop_pending_updates: false }).catch(() => {});

  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      await bot.start({
        onStart: (botInfo) => {
          logger.info({ username: botInfo.username, attempt }, 'Telegram bot started');
        },
      });
      break;
    } catch (err) {
      if (shuttingDown) break;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('409') && attempt < 10) {
        logger.warn({ attempt, msg }, 'Telegram 409 conflict during deploy overlap, retrying in 3s...');
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      throw err;
    }
  }
}

bootstrap().catch(async (err) => {
  getLogger().fatal({ err }, 'Fatal startup error');
  await disconnectPrisma();
  process.exit(1);
});
