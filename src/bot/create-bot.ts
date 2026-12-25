import { Bot } from 'grammy';
import { BotContext } from '../types/bot';
import { UserService } from '../modules/users/user.service';
import { CashService } from '../modules/cash/cash.service';
import { PaymentService } from '../modules/payments/payment.service';
import { ExpenseService } from '../modules/expenses/expense.service';
import { DebtService } from '../modules/debts/debt.service';
import { DailyClosingService } from '../accounting/closing/daily-closing.service';
import { CustomerService } from '../modules/customers/customer.service';
import { ParcelService } from '../modules/parcels/parcel.service';
import { ParcelRecordService } from '../modules/parcel-records/parcel-record.service';
import { ReportService } from '../modules/reports/report.service';
import { FinanceAiService } from '../ai/finance/finance-ai.service';
import { DirectorAiService } from '../ai/director/director-ai.service';
import { ParcelAiService } from '../ai/parcel/parcel-ai.service';
import { AlertAiService } from '../ai/alerts/alert-ai.service';
import { ParcelOcrService } from '../ai/receipt/parcel-ocr.service';
import { createAuthMiddleware } from './middlewares/auth';
import { createRateLimitMiddleware } from './middlewares/rate-limit';
import { createStartHandlers } from './handlers/start';
import { createAccountingHandlers } from './handlers/accounting';
import { createParcelCustomerHandlers } from './handlers/parcels-customers';
import { clearZakasWizard, createParcelRecordHandlers } from './handlers/parcel-records';
import { createReportHandlers } from './handlers/reports';
import { createAiHandlers } from './handlers/ai';
import { createSettingsHandlers } from './handlers/settings';
import { createMenuHandlers } from './handlers/menu';
import { isMainMenuLabel } from './keyboards/main-menu';
import { clearPendingStep } from './scenes/conversation-state';
import { getLogger } from '../utils/logger';

export interface CreateBotOptions {
  token: string;
  userService: UserService;
  cashService: CashService;
  paymentService: PaymentService;
  expenseService: ExpenseService;
  debtService: DebtService;
  dailyClosingService: DailyClosingService;
  customerService: CustomerService;
  parcelService: ParcelService;
  parcelRecordService: ParcelRecordService;
  reportService: ReportService;
  financeAi: FinanceAiService;
  directorAi: DirectorAiService;
  parcelAi: ParcelAiService;
  alertAi: AlertAiService;
  parcelOcr?: {
    parcelOcr: ParcelOcrService;
    botToken: string;
    isConfigured: () => boolean;
  };
  rateLimitMax: number;
  rateLimitWindowMs: number;
}

export function createBot(options: CreateBotOptions): Bot<BotContext> {
  const logger = getLogger();
  const bot = new Bot<BotContext>(options.token);

  bot.use(createRateLimitMiddleware(options.rateLimitMax, options.rateLimitWindowMs));
  bot.use(createAuthMiddleware(options.userService));

  // Clear any active wizard state when the user taps a main menu button or /start
  bot.use(async (ctx, next) => {
    const text = ctx.message?.text;
    if (text && ctx.from && (isMainMenuLabel(text) || text.startsWith('/start'))) {
      clearPendingStep(ctx.from.id);
      clearZakasWizard(ctx.from.id);
    }
    if (ctx.message && ctx.chat) {
      void ctx.replyWithChatAction('typing').catch(() => {});
    }
    await next();
  });

  bot.use(createStartHandlers());
  bot.use(
    createParcelRecordHandlers(options.parcelRecordService, options.parcelOcr, {
      cashService: options.cashService,
      userService: options.userService,
      expenseService: options.expenseService,
    })
  );
  bot.use(
    createParcelCustomerHandlers({
      customerService: options.customerService,
      parcelService: options.parcelService,
    })
  );
  bot.use(
    createAccountingHandlers({
      cashService: options.cashService,
      paymentService: options.paymentService,
      expenseService: options.expenseService,
      debtService: options.debtService,
      dailyClosingService: options.dailyClosingService,
      userService: options.userService,
    })
  );
  bot.use(createReportHandlers(options.reportService));
  bot.use(
    createAiHandlers({
      financeAi: options.financeAi,
      directorAi: options.directorAi,
      parcelAi: options.parcelAi,
      alertAi: options.alertAi,
    })
  );
  bot.use(
    createSettingsHandlers({
      userService: options.userService,
      cashService: options.cashService,
    })
  );
  bot.use(createMenuHandlers());

  bot.catch((err) => {
    logger.error(
      {
        err: err.error,
        updateId: err.ctx.update.update_id,
        userId: err.ctx.from?.id,
      },
      'Bot update processing error'
    );
  });

  return bot;
}
