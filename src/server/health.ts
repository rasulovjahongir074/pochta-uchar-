import http, { IncomingMessage, Server, ServerResponse } from 'node:http';
import { getLogger } from '../utils/logger';
import { AuthUser } from '../types/bot';
import { ReportService } from '../modules/reports/report.service';
import { generateMonthlyExcelForBranch } from '../modules/reports/monthly-excel.service';
import { getPrismaClient } from '../database/prisma';
import { ParcelRecordService } from '../modules/parcel-records/parcel-record.service';
import { UserService } from '../modules/users/user.service';
import { CashService } from '../modules/cash/cash.service';
import { ExpenseRepository, ExpenseService } from '../modules/expenses/expense.service';
import { DebtRepository } from '../modules/debts/debt.service';
import { PaymentRepository } from '../modules/payments/payment.service';
import { DailyClosingRepository, DailyClosingService } from '../accounting/closing/daily-closing.service';
import { FinanceAiService } from '../ai/finance/finance-ai.service';
import { DirectorAiService } from '../ai/director/director-ai.service';
import { AlertAiService } from '../ai/alerts/alert-ai.service';
import {
  ADMIN_COOKIE_NAME,
  createSessionToken,
  parseCookies,
  verifySessionToken,
} from './web-auth';
import { renderDashboardPage, renderLoginPage } from './dashboard-view';

export interface HealthCheckDeps {
  checkDb: () => Promise<boolean>;
}

export interface AppServerDeps extends HealthCheckDeps {
  botToken: string;
  adminWebPassword: string;
  sessionSecret: string;
  branchId: string;
  branchName: string;
  adminUserFallback: () => Promise<AuthUser | null>;
  reportService: ReportService;
  parcelRecordService: ParcelRecordService;
  userService: UserService;
  cashService: CashService;
  expenseService: ExpenseService;
  expenseRepo: ExpenseRepository;
  debtRepo?: DebtRepository;
  paymentRepo?: PaymentRepository;
  dailyClosingService: DailyClosingService;
  dailyClosingRepo: DailyClosingRepository;
  financeAi?: FinanceAiService;
  directorAi?: DirectorAiService;
  alertAi?: AlertAiService;
  telegramWebhookHandler?: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void;
}

async function readBody(req: IncomingMessage, maxBytes = 1_048_576): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('PAYLOAD_TOO_LARGE: So‘rov hajmi juda katta.');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}

function sendHtml(res: ServerResponse, statusCode: number, html: string): void {
  res.writeHead(statusCode, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

export function createHealthServer(deps: HealthCheckDeps): Server {
  const logger = getLogger();

  return http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && req.url === '/health') {
      try {
        const dbConnected = await deps.checkDb();
        const statusCode = dbConnected ? 200 : 503;

        sendJson(res, statusCode, {
          status: dbConnected ? 'ok' : 'degraded',
          service: 'uchar-express-ai',
          database: dbConnected ? 'connected' : 'disconnected',
          timestamp: new Date().toISOString(),
        });
      } catch (error) {
        logger.error({ err: error }, 'Health check failed');
        sendJson(res, 500, {
          status: 'error',
          service: 'uchar-express-ai',
          database: 'error',
          timestamp: new Date().toISOString(),
        });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not Found' });
  });
}

export function createAppServer(deps: AppServerDeps): Server {
  const logger = getLogger();

  return http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
    const pathname = parsedUrl.pathname;

    try {
      // 0. Telegram Webhook (when running on Render/HTTPS)
      if (
        req.method === 'POST' &&
        pathname === '/telegram-webhook' &&
        deps.telegramWebhookHandler
      ) {
        try {
          await deps.telegramWebhookHandler(req, res);
        } catch (whErr) {
          logger.error({ err: whErr }, 'Telegram webhook handler error');
          if (!res.headersSent) {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('OK');
          }
        }
        return;
      }

      // 1. Health check (public for Render/UptimeRobot — supports both GET and HEAD)
      if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/health') {
        const dbConnected = await deps.checkDb();
        const statusCode = dbConnected ? 200 : 503;
        if (req.method === 'HEAD') {
          res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end();
          return;
        }
        sendJson(res, statusCode, {
          status: dbConnected ? 'ok' : 'degraded',
          service: 'uchar-express-ai',
          database: dbConnected ? 'connected' : 'disconnected',
          timestamp: new Date().toISOString(),
        });
        return;
      }

      // 2. Login & Logout
      if (req.method === 'POST' && pathname === '/api/login') {
        const raw = await readBody(req);
        const params = new URLSearchParams(raw);
        const password = params.get('password') ?? '';

        if (password !== deps.adminWebPassword) {
          sendHtml(res, 401, renderLoginPage('Parol noto‘g‘ri!'));
          return;
        }

        const token = createSessionToken(deps.sessionSecret);
        res.writeHead(302, {
          Location: '/',
          'Set-Cookie': `${ADMIN_COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400`,
        });
        res.end();
        return;
      }

      if (req.method === 'POST' && pathname === '/api/logout') {
        res.writeHead(302, {
          Location: '/',
          'Set-Cookie': `${ADMIN_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`,
        });
        res.end();
        return;
      }

      const cookies = parseCookies(req);
      const isAuthed = verifySessionToken(deps.sessionSecret, cookies[ADMIN_COOKIE_NAME]);

      // 3. Root HTML page (Admin Login or Admin Dashboard)
      if (req.method === 'GET' && pathname === '/') {
        if (!isAuthed) {
          sendHtml(res, 200, renderLoginPage());
          return;
        }
        sendHtml(res, 200, renderDashboardPage(deps.branchName));
        return;
      }

      // 4. Protected Admin API routes
      if (pathname.startsWith('/api/admin/')) {
        if (!isAuthed) {
          sendJson(res, 401, { error: 'Unauthorized: Administrator kirishi talab qilinadi.' });
          return;
        }

        const adminActor = await deps.adminUserFallback();
        if (!adminActor) {
          sendJson(res, 500, { error: 'Administrator foydalanuvchi bazada topilmadi.' });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/admin/overview') {
          const periodParam = (parsedUrl.searchParams.get('period') ?? 'DAILY').toUpperCase();
          const period =
            periodParam === 'WEEKLY' || periodParam === 'MONTHLY' ? periodParam : 'DAILY';
          const dateParam = parsedUrl.searchParams.get('date');
          const targetDate =
            dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
              ? new Date(`${dateParam}T12:00:00.000Z`)
              : new Date();

          const dayStart = new Date(
            Date.UTC(
              targetDate.getUTCFullYear(),
              targetDate.getUTCMonth(),
              targetDate.getUTCDate()
            )
          );
          const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000 - 1);
          const expenseFrom =
            period === 'DAILY'
              ? dayStart
              : new Date(targetDate.getTime() - 30 * 24 * 60 * 60 * 1000);
          const expenseTo = period === 'DAILY' ? dayEnd : targetDate;

          const chartDays = 14;
          const chartFrom = new Date(dayStart.getTime() - (chartDays - 1) * 24 * 60 * 60 * 1000);

          const [
            report,
            zakasReport,
            expenses,
            closings,
            employees,
            clickTxs,
            debts,
            chartPayments,
            chartExpenses,
            chartParcels,
          ] = await Promise.all([
            deps.reportService.generateReport(adminActor, period, targetDate),
            deps.parcelRecordService.getAdminReport(adminActor, targetDate),
            deps.expenseRepo.listBranchExpenses(adminActor.branchId, {
              from: expenseFrom,
              to: expenseTo,
            }),
            deps.dailyClosingRepo.listByBranchAndDate(adminActor.branchId, dayStart),
            deps.userService.listBranchUsers(adminActor),
            deps.paymentRepo
              ? deps.paymentRepo.listClickTransactions(adminActor.branchId, {
                  from: expenseFrom,
                  to: expenseTo,
                })
              : Promise.resolve([]),
            deps.debtRepo
              ? deps.debtRepo.listByBranch(adminActor.branchId, false)
              : Promise.resolve([]),
            deps.paymentRepo
              ? deps.paymentRepo.listBranchPayments(adminActor.branchId, {
                  from: chartFrom,
                  to: dayEnd,
                })
              : Promise.resolve([]),
            deps.expenseRepo.listBranchExpenses(adminActor.branchId, {
              from: chartFrom,
              to: dayEnd,
            }),
            deps.parcelRecordService.getAdminReport(adminActor, targetDate).catch(() => null),
          ]);

          const chartMap = new Map<
            string,
            { date: string; cash: number; click: number; expenses: number }
          >();
          for (let i = 0; i < chartDays; i++) {
            const d = new Date(chartFrom.getTime() + i * 24 * 60 * 60 * 1000);
            const key = d.toISOString().slice(0, 10);
            chartMap.set(key, { date: key, cash: 0, click: 0, expenses: 0 });
          }
          for (const p of chartPayments) {
            if (p.status === 'CANCELLED' || p.status === 'REFUNDED') continue;
            const key = p.paidAt.toISOString().slice(0, 10);
            const entry = chartMap.get(key);
            if (!entry) continue;
            if (p.method === 'CASH') entry.cash += Number(p.amount);
            else if (p.method === 'CLICK') entry.click += Number(p.amount);
          }
          for (const ex of chartExpenses) {
            if (ex.approvalStatus === 'REJECTED') continue;
            const key = ex.expenseDate.toISOString().slice(0, 10);
            const entry = chartMap.get(key);
            if (!entry) continue;
            entry.expenses += Number(ex.amount);
          }
          const dailyChart = Array.from(chartMap.values());
          void chartParcels;

          sendJson(res, 200, {
            report,
            zakasReport,
            expenses,
            closings,
            employees,
            clickTxs,
            debts,
            dailyChart,
          });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/admin/export') {
          const periodParam = (parsedUrl.searchParams.get('period') ?? 'DAILY').toUpperCase();
          const period =
            periodParam === 'WEEKLY' || periodParam === 'MONTHLY' ? periodParam : 'DAILY';
          const dateParam = parsedUrl.searchParams.get('date');
          const targetDate =
            dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
              ? new Date(`${dateParam}T12:00:00.000Z`)
              : new Date();
          const report = await deps.reportService.generateReport(
            adminActor,
            period,
            targetDate
          );
          const csv = deps.reportService.exportReportToCsv(report);
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': `attachment; filename="uchar-express-${period.toLowerCase()}-${targetDate.toISOString().slice(0, 10)}.csv"`,
          });
          res.end(csv);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/admin/export-phones') {
          const rows = await getPrismaClient().parcelRecord.findMany({
            where: {
              branchId: adminActor.branchId,
              recipientPhone: { not: null },
              status: { not: 'CANCELLED' },
            },
            select: {
              parcelCode: true,
              recipientName: true,
              recipientPhone: true,
              amountReceived: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
          });
          const header = ['Zakas ID', 'Qabul qiluvchi', 'Telefon', 'Summa', 'Sana'];
          const csvLines = [
            header,
            ...rows.map((r) => [
              r.parcelCode,
              r.recipientName ?? '',
              r.recipientPhone ?? '',
              r.amountReceived.toString(),
              r.createdAt.toISOString().slice(0, 10),
            ]),
          ]
            .map((line) => line.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
            .join('\n');
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="qabul-qiluvchilar-telefon.csv"',
          });
          res.end(`\uFEFF${csvLines}`);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/admin/export-xlsx') {
          const dateParam = parsedUrl.searchParams.get('date');
          const targetDate =
            dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
              ? new Date(`${dateParam}T12:00:00.000Z`)
              : new Date();
          const { buffer, filename } = await generateMonthlyExcelForBranch({
            prisma: getPrismaClient(),
            branchId: adminActor.branchId,
            branchName: adminActor.branchName,
            targetDate,
          });
          res.writeHead(200, {
            'Content-Type':
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': `attachment; filename="${filename}"`,
          });
          res.end(buffer);
          return;
        }

        if (req.method === 'GET' && pathname.startsWith('/api/admin/photo/')) {
          const fileId = decodeURIComponent(pathname.replace('/api/admin/photo/', ''));
          const fileMetaRes = await fetch(
            `https://api.telegram.org/bot${deps.botToken}/getFile?file_id=${encodeURIComponent(fileId)}`
          );
          const fileMeta = (await fileMetaRes.json()) as {
            ok: boolean;
            result?: { file_path?: string };
          };
          if (!fileMeta.ok || !fileMeta.result?.file_path) {
            sendJson(res, 404, { error: 'Rasm topilmadi' });
            return;
          }
          const imgRes = await fetch(
            `https://api.telegram.org/file/bot${deps.botToken}/${fileMeta.result.file_path}`
          );
          const buf = Buffer.from(await imgRes.arrayBuffer());
          res.writeHead(200, {
            'Content-Type': imgRes.headers.get('content-type') ?? 'image/jpeg',
            'Cache-Control': 'private, max-age=3600',
          });
          res.end(buf);
          return;
        }

        if (req.method === 'POST' && pathname === '/api/admin/employees') {
          const body = JSON.parse(await readBody(req)) as {
            telegramId?: string;
            fullName?: string;
            phone?: string;
            role?: 'ADMIN' | 'EMPLOYEE';
          };
          const created = await deps.userService.registerEmployee(adminActor, {
            telegramId: body.telegramId ?? '',
            fullName: body.fullName ?? '',
            phone: body.phone || null,
            role: body.role === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE',
          });
          await deps.cashService.getOrCreateEmployeeCashAccount(created);
          sendJson(res, 201, created);
          return;
        }

        const roleMatch = pathname.match(/^\/api\/admin\/employees\/([^/]+)\/role$/);
        if (req.method === 'POST' && roleMatch) {
          const body = JSON.parse(await readBody(req)) as { role?: 'ADMIN' | 'EMPLOYEE' };
          const updated = await deps.userService.changeRole(
            adminActor,
            roleMatch[1]!,
            body.role === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE'
          );
          sendJson(res, 200, updated);
          return;
        }

        const toggleMatch = pathname.match(/^\/api\/admin\/employees\/([^/]+)\/toggle$/);
        if (req.method === 'POST' && toggleMatch) {
          const body = JSON.parse(await readBody(req)) as { isActive?: boolean };
          const updated = await deps.userService.setActiveStatus(
            adminActor,
            toggleMatch[1]!,
            Boolean(body.isActive)
          );
          sendJson(res, 200, updated);
          return;
        }

        const expApproveMatch = pathname.match(/^\/api\/admin\/expenses\/([^/]+)\/approve$/);
        if (req.method === 'POST' && expApproveMatch) {
          const updated = await deps.expenseService.approveExpense(
            adminActor,
            expApproveMatch[1]!
          );
          sendJson(res, 200, updated);
          return;
        }

        const expCancelMatch = pathname.match(/^\/api\/admin\/expenses\/([^/]+)\/cancel$/);
        if (req.method === 'POST' && expCancelMatch) {
          const updated = await deps.expenseService.cancelExpense(
            adminActor,
            expCancelMatch[1]!,
            'Admin web paneldan bekor qilindi'
          );
          sendJson(res, 200, updated);
          return;
        }

        const expReimburseMatch = pathname.match(/^\/api\/admin\/expenses\/([^/]+)\/reimburse$/);
        if (req.method === 'POST' && expReimburseMatch) {
          const mainCash = await deps.cashService.getBranchMainCashAccount(adminActor.branchId);
          const updated = await deps.expenseService.reimbursePersonalExpense(
            adminActor,
            expReimburseMatch[1]!,
            mainCash.id
          );
          sendJson(res, 200, updated);
          return;
        }

        const cancelLinkedExpenses = async (parcelCode: string, reason: string) => {
          const branchExpenses = await deps.expenseRepo.listBranchExpenses(adminActor.branchId);
          for (const ex of branchExpenses) {
            if (
              ex.approvalStatus !== 'REJECTED' &&
              ex.approvalStatus !== 'REIMBURSED' &&
              ex.note?.includes(`Zakas #${parcelCode}`)
            ) {
              await deps.expenseService.cancelExpense(adminActor, ex.id, reason);
            }
          }
        };

        const zakasRemoveDelivMatch = pathname.match(/^\/api\/admin\/zakas\/([^/]+)\/remove-delivery$/);
        if (req.method === 'POST' && zakasRemoveDelivMatch) {
          const code = decodeURIComponent(zakasRemoveDelivMatch[1]!);
          const rec = await deps.parcelRecordService.findByCode(adminActor, code);
          if (!rec) {
            sendJson(res, 404, { error: 'Zakas topilmadi' });
            return;
          }
          if (rec.status === 'CANCELLED') {
            sendJson(res, 400, { error: 'Bekor qilingan zakasni o‘zgartirib bo‘lmaydi' });
            return;
          }
          if (Number(rec.amountReceived) < 25000) {
            sendJson(res, 400, { error: 'Zakas summasi 25 000 so‘mdan kam' });
            return;
          }
          const newAmount = String(Number(rec.amountReceived) - 25000);
          const updated = await deps.parcelRecordService.correctParcelRecordPayment(adminActor, {
            parcelCode: rec.parcelCode,
            newAmount,
            newMethod: rec.paymentMethod,
            reason: '🏃 O‘zi olib ketdi (yetkazib berish o‘chirildi -25 000)',
          });
          await cancelLinkedExpenses(
            rec.parcelCode,
            'Yetkazib berish o‘chirildi (O‘zi olib ketdi)'
          );
          sendJson(res, 200, updated);
          return;
        }

        const zakasCorrectMatch = pathname.match(/^\/api\/admin\/zakas\/([^/]+)\/correct$/);
        if (req.method === 'POST' && zakasCorrectMatch) {
          const code = decodeURIComponent(zakasCorrectMatch[1]!);
          const body = JSON.parse(await readBody(req)) as {
            amount?: string | number;
            method?: 'CASH' | 'CLICK' | 'NONE';
            reason?: string;
          };
          const method =
            body.method === 'CLICK' ? 'CLICK' : body.method === 'NONE' ? 'NONE' : 'CASH';
          const updated = await deps.parcelRecordService.correctParcelRecordPayment(adminActor, {
            parcelCode: code,
            newAmount: String(body.amount ?? '0'),
            newMethod: method,
            reason: body.reason?.trim() || 'Admin web paneldan tuzatildi',
          });
          sendJson(res, 200, updated);
          return;
        }

        const zakasCancelMatch = pathname.match(/^\/api\/admin\/zakas\/([^/]+)\/cancel$/);
        if (req.method === 'POST' && zakasCancelMatch) {
          const code = decodeURIComponent(zakasCancelMatch[1]!);
          const updated = await deps.parcelRecordService.cancelParcelRecord(
            adminActor,
            code,
            'Admin web paneldan bekor qilindi'
          );
          await cancelLinkedExpenses(updated.parcelCode, 'Zakas bekor qilindi');
          sendJson(res, 200, updated);
          return;
        }

        const closeReviewMatch = pathname.match(/^\/api\/admin\/closings\/([^/]+)\/review$/);
        if (req.method === 'POST' && closeReviewMatch) {
          const body = JSON.parse(await readBody(req)) as {
            decision?: 'APPROVED' | 'REJECTED';
            adminNote?: string;
          };
          const updated = await deps.dailyClosingService.reviewClosing(
            adminActor,
            closeReviewMatch[1]!,
            body.decision === 'REJECTED' ? 'REJECTED' : 'APPROVED',
            body.adminNote
          );
          sendJson(res, 200, updated);
          return;
        }

        if (req.method === 'GET' && pathname === '/api/admin/ai/discrepancy') {
          if (!deps.financeAi) {
            sendJson(res, 503, { error: 'AI servislari ulanmagan.' });
            return;
          }
          const analysis = await deps.financeAi.investigateDiscrepancy(adminActor);
          sendJson(res, 200, { analysis });
          return;
        }

        if (req.method === 'GET' && pathname === '/api/admin/ai/summary') {
          if (!deps.financeAi || !deps.alertAi) {
            sendJson(res, 503, { error: 'AI servislari ulanmagan.' });
            return;
          }
          const [finance, alerts] = await Promise.all([
            deps.financeAi.analyzeBranchFinance(adminActor, 'DAILY'),
            deps.alertAi.checkAlerts(adminActor),
          ]);
          sendJson(res, 200, { finance, alerts });
          return;
        }

        if (req.method === 'POST' && pathname === '/api/admin/ai/ask') {
          if (!deps.directorAi) {
            sendJson(res, 503, { error: 'Director AI ulanmagan.' });
            return;
          }
          const body = JSON.parse(await readBody(req)) as { question?: string };
          const answer = await deps.directorAi.ask(adminActor, body.question ?? '');
          sendJson(res, 200, answer);
          return;
        }
      }

      sendJson(res, 404, { error: 'Not Found' });
    } catch (err) {
      logger.error({ err, pathname }, 'Web server request error');
      const msg = err instanceof Error ? err.message : 'Server xatoligi';
      sendJson(res, 400, { error: msg.replace(/^[A-Z_]+:\s*/, '') });
    }
  });
}
