import { Composer, InlineKeyboard } from 'grammy';
import { PaymentCategory, PaymentMethod } from '@prisma/client';
import { BotContext } from '../../types/bot';
import { MENU_LABELS } from '../keyboards/main-menu';
import { CashService } from '../../modules/cash/cash.service';
import { PaymentService } from '../../modules/payments/payment.service';
import { ExpenseService } from '../../modules/expenses/expense.service';
import { DebtService } from '../../modules/debts/debt.service';
import { DailyClosingService, getDayRange } from '../../accounting/closing/daily-closing.service';
import { UserService } from '../../modules/users/user.service';
import { notifyCashBalanceUpdate } from '../../modules/notifications/cash-alert.helper';
import { sendPhotoToArchiveGroup } from '../../modules/notifications/group-archive.helper';
import { requireRole } from '../middlewares/rbac';
import { formatUzs, ZERO, expandShortSum, toDecimal } from '../../accounting/calculations/money';
import {
  clearPendingStep,
  getPendingStep,
  PendingActionType,
  setPendingStep,
} from '../scenes/conversation-state';

export interface AccountingHandlerDeps {
  cashService: CashService;
  paymentService: PaymentService;
  expenseService: ExpenseService;
  debtService: DebtService;
  dailyClosingService: DailyClosingService;
  userService: UserService;
}

function parseAmountAndNote(text: string): { amount: string; note: string } {
  const parts = text.trim().split(/\s+/);
  const rawAmount = expandShortSum(parts[0] ?? '');
  if (!/^\d+(\.\d{1,2})?$/.test(rawAmount)) {
    throw new Error('INVALID_INPUT: Summa raqamda bo‘lishi kerak. Masalan: 150000 (yoki 150) Izoh');
  }
  const note = parts.slice(1).join(' ').trim();
  return { amount: rawAmount, note };
}

function formatErrorForUser(err: unknown): string {
  const msg = err instanceof Error ? err.message : 'Noma’lum xatolik yuz berdi.';
  return `❌ Xatolik: ${msg.replace(/^[A-Z_]+:\s*/, '')}`;
}

export function createAccountingHandlers(deps: AccountingHandlerDeps): Composer<BotContext> {
  const composer = new Composer<BotContext>();

  // 💵 Kassam
  composer.hears(MENU_LABELS.MY_CASH, async (ctx) => {
    const user = ctx.authUser!;
    try {
      const todayRange = getDayRange(new Date());
      const accounts = await deps.cashService.listAccessibleAccounts(user);
      let totalCash = ZERO;
      const accountLines: string[] = [];

      for (const acc of accounts) {
        const { balance } = await deps.cashService.getAccountBalanceSummary(
          user,
          acc.id,
          todayRange
        );
        totalCash = totalCash.plus(balance.expectedBalance);
        const netCashRevenue = balance.cashRevenue.minus(balance.refundsOut);
        const inflows = balance.cashInflows.plus(balance.transfersIn);
        const hasActivity =
          balance.openingBalance.gt(ZERO) ||
          netCashRevenue.gt(ZERO) ||
          inflows.gt(ZERO) ||
          balance.cashExpenses.gt(ZERO) ||
          balance.transfersOut.gt(ZERO) ||
          !balance.expectedBalance.eq(ZERO);

        if (!hasActivity && acc.ownerId !== user.id) {
          accountLines.push(`• *${acc.name}:* 0 so‘m`);
          continue;
        }

        accountLines.push(`\n*${acc.name}*`);
        if (balance.openingBalance.gt(ZERO)) {
          accountLines.push(`• Boshlang‘ich: ${formatUzs(balance.openingBalance)}`);
        }
        accountLines.push(`• Naqd tushum: ${formatUzs(netCashRevenue)}`);
        if (inflows.gt(ZERO)) {
          accountLines.push(`• Kirimlar: ${formatUzs(inflows)}`);
        }
        if (balance.cashExpenses.gt(ZERO)) {
          accountLines.push(`• Xarajatlar: ${formatUzs(balance.cashExpenses)}`);
        }
        if (balance.transfersOut.gt(ZERO)) {
          accountLines.push(`• O‘tkazmalar (chiqim): ${formatUzs(balance.transfersOut)}`);
        }
        accountLines.push(`• *Kassada bo‘lishi kerak:* ${formatUzs(balance.expectedBalance)}`);
      }

      const lines: string[] = [
        `💰 *KASSADA BO‘LISHI KERAK: ${formatUzs(totalCash)}*`,
        ...accountLines,
      ];

      const personalDebt = await deps.expenseService.getEmployeePersonalDebtTotal(user);
      if (personalDebt.gt(ZERO)) {
        lines.push(`\n👤 Shaxsiy xarajat bo‘yicha qarzdorlik: ${formatUzs(personalDebt)}`);
      }

      const own = await deps.cashService.getOrCreateEmployeeCashAccount(user);
      const kb = new InlineKeyboard()
        .text('🌅 Boshlang‘ich qoldiq kiritish', `cash:open:${own.id}`)
        .row()
        .text('➕ Kassaga kirim', `cash:inflow:${own.id}`);

      await ctx.reply(lines.join('\n'), { parse_mode: 'Markdown', reply_markup: kb });
    } catch (err) {
      await ctx.reply(formatErrorForUser(err));
    }
  });

  composer.callbackQuery(/^cash:(open|inflow):(.+)$/, async (ctx) => {
    const mode = ctx.match[1]!;
    const cashAccountId = ctx.match[2]!;
    setPendingStep(ctx.from.id, {
      action: mode === 'open' ? 'CASH_OPENING_BALANCE' : 'CASH_MANUAL_INFLOW',
      cashAccountId,
    });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      mode === 'open'
        ? '🌅 Ertalabki boshlang‘ich qoldiq summasini kiriting (masalan: `100000 Qaytim puli`):'
        : '➕ Kassaga kirim summasi va izohini kiriting (masalan: `200000 Qo‘shimcha kirim`):',
      { parse_mode: 'Markdown' }
    );
  });

  // 💰 To‘lovlar
  composer.hears(MENU_LABELS.PAYMENTS, async (ctx) => {
    const user = ctx.authUser!;
    const range = getDayRange(new Date());
    const breakdown = await deps.paymentService.getRevenueBreakdown(user, range);
    const clickSummary = await deps.paymentService.getClickSummary(user, range);

    const kb = new InlineKeyboard()
      .text('💵 Naqd — Posilka (COD)', 'pay:PAYMENT_CASH_COD')
      .row()
      .text('💵 Naqd — Yetkazib berish', 'pay:PAYMENT_CASH_DELIVERY')
      .text('💵 Naqd — Xizmat haqi', 'pay:PAYMENT_CASH_SERVICE')
      .row()
      .text('💳 Click — Posilka (COD)', 'pay:PAYMENT_CLICK_COD')
      .row()
      .text('💳 Click — Yetkazib berish', 'pay:PAYMENT_CLICK_DELIVERY')
      .text('💳 Click — Xizmat haqi', 'pay:PAYMENT_CLICK_SERVICE')
      .row()
      .text('📸 Rasmi yo‘q Click to‘lovlar', 'clk_missing_photos')
      .text('🖼 Bugungi Click cheklari', 'clk_photos_today');

    if (user.role === 'ADMIN') {
      kb.row().text('🔄 Click hisoboti bilan solishtirish', 'pay:CLICK_RECONCILE');
    }

    await ctx.reply(
      `💰 *Bugungi to‘lovlar*\n\n` +
        `• Naqd jami: ${formatUzs(breakdown.cashGross)}\n` +
        `• Click jami (kompaniya hisobi): ${formatUzs(clickSummary.netClickRevenue)}\n` +
        `• Posilka COD (daromad emas): ${formatUzs(breakdown.parcelCodTotal)}\n` +
        `• Filial xizmat daromadi: ${formatUzs(breakdown.serviceIncomeTotal)}\n\n` +
        `Yangi to‘lov kiritish uchun turini tanlang:`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery(/^pay:(PAYMENT_.+|CLICK_RECONCILE)$/, async (ctx) => {
    const action = ctx.match[1] as PendingActionType;
    if (action === 'CLICK_RECONCILE' && ctx.authUser?.role !== 'ADMIN') {
      await ctx.answerCallbackQuery({ text: 'Faqat administrator uchun!', show_alert: true });
      return;
    }
    setPendingStep(ctx.from.id, { action });
    await ctx.answerCallbackQuery();
    if (action === 'CLICK_RECONCILE') {
      await ctx.reply(
        '💳 Click ilovasida / bankda bugun haqiqatda tushgan jami summani kiriting (masalan: `450000`):\nBekor qilish: /cancel',
        { parse_mode: 'Markdown' }
      );
      return;
    }
    await ctx.reply(
      'Summa va izohni kiriting (masalan: `85000 Posilka #123`):\nBekor qilish uchun /cancel yuboring.',
      { parse_mode: 'Markdown' }
    );
  });

  composer.callbackQuery('clk_missing_photos', async (ctx) => {
    await ctx.answerCallbackQuery();
    const missing = await deps.paymentService.listClickWithoutReceipt(ctx.authUser!);
    if (missing.length === 0) {
      await ctx.reply('✅ Barcha Click to‘lovlariga chek rasmi yuklangan!');
      return;
    }

    const kb = new InlineKeyboard();
    for (const m of missing) {
      if (!m.paymentId) continue;
      const label = `📸 ${formatUzs(m.amount)}${m.note ? ` (${m.note.slice(0, 18)})` : ''}`;
      kb.text(label, `clk_photo:${m.paymentId}`).row();
    }

    await ctx.reply(
      `📸 *Rasmi yuklanmagan Click to‘lovlar (${missing.length} ta):*\n` +
        `Qaysi biriga rasm yuklamoqchisiz, tanlang:`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery('clk_photos_today', async (ctx) => {
    await ctx.answerCallbackQuery();
    const range = getDayRange(new Date());
    const withPhotos = await deps.paymentService.listClickWithReceipt(ctx.authUser!, {
      from: range.from,
      to: range.to,
    });
    if (withPhotos.length === 0) {
      await ctx.reply('Bugungi Click to‘lovlariga hali chek rasmi yuklanmagan.');
      return;
    }
    for (const tx of withPhotos.slice(0, 10)) {
      if (!tx.receiptFileId) continue;
      await ctx.replyWithPhoto(tx.receiptFileId, {
        caption: `💳 Click: ${formatUzs(tx.amount)}${tx.note ? `\n📝 ${tx.note}` : ''}`,
      });
    }
  });

  composer.callbackQuery(/^clk_photo:(.+)$/, async (ctx) => {
    const paymentId = ctx.match[1]!;
    setPendingStep(ctx.from.id, { action: 'CLICK_RECEIPT_UPLOAD', paymentId });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      '📸 Click to‘lov cheki (skrinshot) rasmini yuboring:\n_(Bekor qilish: /cancel)_',
      { parse_mode: 'Markdown' }
    );
  });

  // 🧾 Xarajatlar
  composer.hears(MENU_LABELS.EXPENSES, async (ctx) => {
    const user = ctx.authUser!;
    const personalDebt = await deps.expenseService.getEmployeePersonalDebtTotal(user);
    const kb = new InlineKeyboard()
      .text('🚚 Yetkazib berish — 25 000 so‘m', 'exp:QUICK_DELIVERY_25000')
      .row()
      .text('📋 Qarzlar / Bo‘lib to‘lash', 'debt:menu')
      .row()
      .text('🏢 Filial kassasidan (Naqd)', 'exp:EXPENSE_BRANCH_CASH')
      .row()
      .text('👤 Shaxsiy mablag‘imdan', 'exp:EXPENSE_PERSONAL')
      .row()
      .text('🖼 Bugungi xarajat cheklari', 'exp:photos_today')
      .text('🗑 Xarajatni bekor qilish', 'exp:cancel_list');

    await ctx.reply(
      `🧾 *Xarajat kiritish*\n\n` +
        `👤 Sizning qoplanmagan shaxsiy xarajatingiz: *${formatUzs(personalDebt)}*\n\n` +
        `Har bir xarajatni darhol kiriting — shunda kun oxirida kassa to‘g‘ri chiqadi.\n` +
        `Xarajat qaysi manbadan qilindi?`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery('exp:photos_today', async (ctx) => {
    await ctx.answerCallbackQuery();
    const range = getDayRange(new Date());
    const list = await deps.expenseService.listTodayExpenses(
      ctx.authUser!,
      range.from,
      range.to
    );
    const withPhotos = list.filter((e) => e.attachments && e.attachments.length > 0);
    if (withPhotos.length === 0) {
      await ctx.reply('Bugungi xarajatlarga hali chek rasmi yuklanmagan.');
      return;
    }
    for (const ex of withPhotos.slice(0, 10)) {
      const fileId = ex.attachments![0]!.fileId;
      await ctx.replyWithPhoto(fileId, {
        caption: `🧾 ${ex.category}: ${formatUzs(ex.amount)}${ex.note ? `\n📝 ${ex.note}` : ''}`,
      });
    }
  });

  composer.callbackQuery(/^exp_photo:(.+)$/, async (ctx) => {
    const expenseId = ctx.match[1]!;
    setPendingStep(ctx.from.id, { action: 'EXPENSE_RECEIPT_UPLOAD', expenseId });
    await ctx.answerCallbackQuery();
    await ctx.reply('📸 Xarajat cheki rasmini yuboring:\n_(Bekor qilish: /cancel)_', {
      parse_mode: 'Markdown',
    });
  });

  composer.callbackQuery('exp:QUICK_DELIVERY_25000', async (ctx) => {
    const user = ctx.authUser!;
    try {
      const own = await deps.cashService.getOrCreateEmployeeCashAccount(user);
      const expense = await deps.expenseService.recordExpense(user, {
        amount: '25000',
        category: 'Yetkazib berish',
        source: 'BRANCH_CASH',
        paymentMethod: 'CASH',
        cashAccountId: own.id,
        note: 'Yetkazib berish xarajati',
      });
      const expectedStr = await notifyCashBalanceUpdate({
        api: ctx.api,
        actor: user,
        userService: deps.userService,
        cashService: deps.cashService,
        cashAccountId: own.id,
        actionLabel: `-${formatUzs(expense.amount)} (Yetkazib berish)`,
      });
      await ctx.answerCallbackQuery({ text: '25 000 so‘m xarajatga yozildi!' });
      await ctx.reply(
        `✅ *Yetkazib berish xarajati saqlandi!*\n` +
          `• Summa: ${formatUzs(expense.amount)}\n` +
          `• Manba: Filial kassasi` +
          (expectedStr ? `\n• 💵 Kassada bo‘lishi kerak: *${expectedStr}*` : ''),
        {
          parse_mode: 'Markdown',
          reply_markup: new InlineKeyboard().text('↩️ Bekor qilish (Xato)', `exp_del:${expense.id}`),
        }
      );
    } catch (err) {
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
      await ctx.reply(formatErrorForUser(err));
    }
  });

  composer.callbackQuery('debt:menu', async (ctx) => {
    await ctx.answerCallbackQuery();
    const debts = await deps.debtService.listOpenDebts(ctx.authUser!);
    const kb = new InlineKeyboard().text('➕ Yangi qarz / bo‘lib to‘lash', 'debt:new').row();

    const lines = ['📋 *Qarzlar / Bo‘lib to‘lash daftari*\n'];
    if (debts.length === 0) {
      lines.push('✅ Hozircha ochiq qarzlar yo‘q.');
    } else {
      for (const d of debts) {
        const rem = toDecimal(d.totalAmount).minus(toDecimal(d.paidAmount));
        lines.push(
          `• *${d.title}*\n  Jami: ${formatUzs(d.totalAmount)} | Berildi: ${formatUzs(d.paidAmount)} | *Qoldi: ${formatUzs(rem)}*`
        );
        kb.text(`💵 To‘lash: ${d.title.slice(0, 15)} (${formatUzs(rem)})`, `debt:pay:${d.id}`).row();
      }
    }

    await ctx.reply(lines.join('\n'), { parse_mode: 'Markdown', reply_markup: kb });
  });

  composer.callbackQuery('debt:new', async (ctx) => {
    setPendingStep(ctx.from.id, { action: 'DEBT_CREATE' });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `📋 *Yangi qarz / bo‘lib to‘lash*\n\n` +
        `Jami summa, hozir berilgan summa va sababni yozing (xohlasangiz **rasm** bilan birga yuboring):\n` +
        `Masalan: \`40 25 Taksi katta karobka\`\n` +
        `_(Agar hozir hech narsa bermagan bo‘lsangiz: \`40 0 Taksi katta karobka\`. Bekor qilish: /cancel)_`,
      { parse_mode: 'Markdown' }
    );
  });

  composer.callbackQuery(/^debt:pay:(.+)$/, async (ctx) => {
    const debtId = ctx.match[1]!;
    const debts = await deps.debtService.listOpenDebts(ctx.authUser!);
    const debt = debts.find((d) => d.id === debtId);
    if (!debt) {
      await ctx.answerCallbackQuery({ text: 'Qarz topilmadi.', show_alert: true });
      return;
    }
    const rem = toDecimal(debt.totalAmount).minus(toDecimal(debt.paidAmount));
    setPendingStep(ctx.from.id, { action: 'DEBT_PAY_INSTALLMENT', debtId });
    await ctx.answerCallbackQuery();

    const kb = new InlineKeyboard().text(
      `✅ Qolganini to‘liq yopish (${formatUzs(rem)})`,
      `debt:pay_full:${debt.id}:${rem.toFixed(0)}`
    );
    await ctx.reply(
      `💵 *${debt.title}* uchun qancha to‘layapsiz?\nQolgan qarz: *${formatUzs(rem)}*`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery(/^debt:pay_full:([^:]+):(\d+(?:\.\d{1,2})?)$/, async (ctx) => {
    const debtId = ctx.match[1]!;
    const payAmount = ctx.match[2]!;
    const user = ctx.authUser!;
    try {
      const updated = await deps.debtService.payInstallment(user, { debtId, payAmount });
      clearPendingStep(ctx.from.id);
      const expectedStr = await notifyCashBalanceUpdate({
        api: ctx.api,
        actor: user,
        userService: deps.userService,
        cashService: deps.cashService,
        actionLabel: `-${formatUzs(payAmount)} (Qarz yopildi: ${updated.title})`,
      });
      await ctx.answerCallbackQuery({ text: 'To‘liq yopildi!' });
      await ctx.reply(
        `✅ *Qarz to‘liq yopildi!* (${updated.title})\n` +
          `• To‘landi: ${formatUzs(payAmount)}` +
          (expectedStr ? `\n• 💵 Kassada bo‘lishi kerak: *${expectedStr}*` : ''),
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
      await ctx.reply(formatErrorForUser(err));
    }
  });

  composer.callbackQuery('exp:cancel_list', async (ctx) => {
    await ctx.answerCallbackQuery();
    const range = getDayRange(new Date());
    const list = await deps.expenseService.listTodayExpenses(
      ctx.authUser!,
      range.from,
      range.to
    );
    const active = list.filter(
      (e) => e.approvalStatus !== 'REJECTED' && e.approvalStatus !== 'REIMBURSED'
    );
    if (active.length === 0) {
      await ctx.reply('Bugun bekor qilish uchun faol xarajat topilmadi.');
      return;
    }
    const kb = new InlineKeyboard();
    for (const ex of active.slice(0, 10)) {
      const noteShort = ex.note ? ` (${ex.note.slice(0, 18)})` : '';
      kb.text(`🗑 ${ex.category} — ${formatUzs(ex.amount)}${noteShort}`, `exp_del:${ex.id}`).row();
    }
    await ctx.reply('🗑 *Qaysi xarajatni bekor qilmoqchisiz?*\n_(Kassadagi pul avtomatik qaytariladi)_', {
      parse_mode: 'Markdown',
      reply_markup: kb,
    });
  });

  composer.callbackQuery(/^exp_del:(.+)$/, async (ctx) => {
    const expenseId = ctx.match[1]!;
    const user = ctx.authUser!;
    try {
      const cancelled = await deps.expenseService.cancelExpense(user, expenseId);
      const expectedStr =
        cancelled.source === 'BRANCH_CASH'
          ? await notifyCashBalanceUpdate({
              api: ctx.api,
              actor: user,
              userService: deps.userService,
              cashService: deps.cashService,
              actionLabel: `+${formatUzs(cancelled.amount)} (Xarajat bekor qilindi: ${cancelled.category})`,
            })
          : null;
      await ctx.answerCallbackQuery({ text: 'Xarajat bekor qilindi!' });
      await ctx.reply(
        `↩️ *Xarajat bekor qilindi!*\n` +
          `• Turi: ${cancelled.category}\n` +
          `• Summa: ${formatUzs(cancelled.amount)} (kassaga qaytarildi)` +
          (expectedStr ? `\n• 💵 Kassada bo‘lishi kerak: *${expectedStr}*` : ''),
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
      await ctx.reply(formatErrorForUser(err));
    }
  });

  composer.callbackQuery(/^exp:(EXPENSE_.+)$/, async (ctx) => {
    const user = ctx.authUser!;
    const action = ctx.match[1] as PendingActionType;
    let cashAccountId: string | undefined;

    if (action === 'EXPENSE_BRANCH_CASH') {
      const own = await deps.cashService.getOrCreateEmployeeCashAccount(user);
      cashAccountId = own.id;
    }

    setPendingStep(ctx.from.id, { action, cashAccountId });
    await ctx.answerCallbackQuery();
    const catKb = new InlineKeyboard()
      .text('🚛 Toshkent magistral', 'exp_cat:Toshkent magistral')
      .text('🚚 Viloyat magistral', 'exp_cat:Viloyat magistral')
      .row()
      .text('🚕 Ichki magistral taksi', 'exp_cat:Ichki magistral taksi')
      .text('📦 Dostavka', 'exp_cat:Dostavka')
      .row()
      .text('🧾 Prochi rasxod', 'exp_cat:Prochi rasxod')
      .text('➕ Qo‘shimcha rasxod', 'exp_cat:Qo‘shimcha rasxod')
      .row()
      .text('🏠 Arenda', 'exp_cat:Arenda')
      .text('💼 Oylik', 'exp_cat:Oylik');
    await ctx.reply(
      'Xarajat turini tanlang yoki to‘g‘ridan-to‘g‘ri summa va izoh yozing (masalan: `45000 Transport taksi`):\n_(Bekor qilish: /cancel)_',
      { parse_mode: 'Markdown', reply_markup: catKb }
    );
  });

  composer.callbackQuery(/^exp_cat:(.+)$/, async (ctx) => {
    const category = ctx.match[1]!;
    const current = getPendingStep(ctx.from.id);
    if (!current || (current.action !== 'EXPENSE_BRANCH_CASH' && current.action !== 'EXPENSE_PERSONAL')) {
      await ctx.answerCallbackQuery({ text: 'Jarayon eskirgan. Qaytadan boshlang.' });
      return;
    }
    setPendingStep(ctx.from.id, { ...current, expenseCategory: category });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `📌 Tur: *${category}*\n\nEndi summani (va xohlasangiz izoh yoki chek rasmini) yuboring (masalan: \`150000\` yoki \`150\`):\n_(Bekor qilish: /cancel)_`,
      { parse_mode: 'Markdown' }
    );
  });

  // Handle photo with caption for expense receipt attachment OR Click receipt screenshot
  composer.on('message:photo', async (ctx, next) => {
    const step = getPendingStep(ctx.from.id);
    if (!step) {
      await next();
      return;
    }

    const photos = ctx.message.photo;
    const bestPhoto = photos[photos.length - 1];

    if (step.action === 'CLICK_RECEIPT_UPLOAD' && step.paymentId) {
      if (!bestPhoto) {
        await ctx.reply('Rasmni o‘qib bo‘lmadi. Qayta yuboring.');
        return;
      }
      try {
        const clickTx = await deps.paymentService.attachClickReceipt(
          ctx.authUser!,
          step.paymentId,
          bestPhoto.file_id
        );
        clearPendingStep(ctx.from.id);
        await ctx.reply('✅ Click to‘lov cheki rasmi saqlandi!');
        sendPhotoToArchiveGroup({
          api: ctx.api,
          branchId: ctx.authUser!.branchId,
          photoFileId: bestPhoto.file_id,
          caption:
            `💳 *CLICK CHEKI*\n` +
            `• Summa: ${formatUzs(clickTx.amount)}\n` +
            `• Xodim: ${ctx.authUser!.fullName}\n` +
            `• Izoh: ${clickTx.note || '—'}`,
        });
      } catch (err) {
        await ctx.reply(formatErrorForUser(err));
      }
      return;
    }

    if (step.action === 'EXPENSE_RECEIPT_UPLOAD' && step.expenseId) {
      if (!bestPhoto) {
        await ctx.reply('Rasmni o‘qib bo‘lmadi. Qayta yuboring.');
        return;
      }
      try {
        await deps.expenseService.attachReceipt(
          ctx.authUser!,
          step.expenseId,
          bestPhoto.file_id
        );
        clearPendingStep(ctx.from.id);
        await ctx.reply('✅ Xarajat cheki rasmi saqlandi!');
        sendPhotoToArchiveGroup({
          api: ctx.api,
          branchId: ctx.authUser!.branchId,
          photoFileId: bestPhoto.file_id,
          caption:
            `🧾 *XARAJAT CHEKI*\n` +
            `• Xodim: ${ctx.authUser!.fullName}`,
        });
      } catch (err) {
        await ctx.reply(formatErrorForUser(err));
      }
      return;
    }

    if (step.action === 'DEBT_CREATE') {
      if (!bestPhoto) {
        await ctx.reply('Rasmni o‘qib bo‘lmadi. Qayta yuboring.');
        return;
      }
      const caption = ctx.message.caption?.trim() ?? '';
      const parts = caption.split(/\s+/);
      const totalAmt = expandShortSum(parts[0] ?? '');
      const paidAmt = expandShortSum(parts[1] ?? '');
      const title = parts.slice(2).join(' ').trim();
      if (!/^\d+(\.\d{1,2})?$/.test(totalAmt) || !/^\d+(\.\d{1,2})?$/.test(paidAmt) || title.length < 2) {
        await ctx.reply(
          '❌ Rasm izohiga yozing: `JamiSumma BerilganSumma Sabab`\nMasalan: `40 25 Taksi katta karobka`',
          { parse_mode: 'Markdown' }
        );
        return;
      }
      try {
        const debt = await deps.debtService.createDebt(ctx.authUser!, {
          title,
          totalAmount: totalAmt,
          initialPaidAmount: paidAmt,
          photoFileId: bestPhoto.file_id,
        });
        clearPendingStep(ctx.from.id);
        const rem = toDecimal(debt.totalAmount).minus(toDecimal(debt.paidAmount));
        const expectedStr =
          Number(paidAmt) > 0
            ? await notifyCashBalanceUpdate({
                api: ctx.api,
                actor: ctx.authUser!,
                userService: deps.userService,
                cashService: deps.cashService,
                actionLabel: `-${formatUzs(paidAmt)} (Qarz: ${debt.title})`,
              })
            : '';
        await ctx.reply(
          `✅ *Qarz rasm bilan saqlandi!*\n` +
            `• Nomi: ${debt.title}\n` +
            `• Jami: ${formatUzs(debt.totalAmount)}\n` +
            `• Hozir berildi: ${formatUzs(debt.paidAmount)}\n` +
            `• *Qoldi:* ${formatUzs(rem)}` +
            (expectedStr ? `\n• 💵 Kassada bo‘lishi kerak: *${expectedStr}*` : ''),
          { parse_mode: 'Markdown' }
        );
      } catch (err) {
        await ctx.reply(formatErrorForUser(err));
      }
      return;
    }

    if (step.action !== 'EXPENSE_BRANCH_CASH' && step.action !== 'EXPENSE_PERSONAL') {
      await next();
      return;
    }

    const user = ctx.authUser!;
    const caption = ctx.message.caption?.trim() ?? '';

    if (!caption) {
      await ctx.reply(
        '❌ Chek rasmi bilan birga summa va izoh yozing (masalan: `45000 Transport taksi`).',
        { parse_mode: 'Markdown' }
      );
      return;
    }

    try {
      const { amount, note } = parseAmountAndNote(caption);
      const [parsedCat = 'Prochi rasxod', ...rest] = note.split(/\s+/).filter(Boolean);
      const category = step.expenseCategory ?? parsedCat;
      const finalNote = step.expenseCategory
        ? note || step.expenseCategory
        : rest.join(' ') || note || undefined;
      const expense = await deps.expenseService.recordExpense(user, {
        amount,
        category,
        source: step.action === 'EXPENSE_PERSONAL' ? 'EMPLOYEE_PERSONAL' : 'BRANCH_CASH',
        paymentMethod: 'CASH',
        cashAccountId: step.cashAccountId,
        note: finalNote,
        receiptFileId: bestPhoto?.file_id,
      });
      clearPendingStep(ctx.from.id);
      const expectedStr =
        !expense.isPersonalDebt && step.cashAccountId
          ? await notifyCashBalanceUpdate({
              api: ctx.api,
              actor: user,
              userService: deps.userService,
              cashService: deps.cashService,
              cashAccountId: step.cashAccountId,
              actionLabel: `-${formatUzs(expense.amount)} (Xarajat: ${expense.category})`,
            })
          : '';
      await ctx.reply(
        `✅ Xarajat chek rasmi bilan saqlandi!\n• Summa: ${formatUzs(expense.amount)}\n• Turi: ${expense.category}\n• Manba: ${expense.isPersonalDebt ? 'Shaxsiy mablag‘ (qarzdorlik)' : 'Filial kassasi'}` +
          (expectedStr ? `\n• 💵 Kassada bo‘lishi kerak: ${expectedStr}` : '')
      );
    } catch (err) {
      await ctx.reply(formatErrorForUser(err));
    }
  });

  // 🔄 Pul o'tkazmalari
  composer.hears(MENU_LABELS.TRANSFERS, async (ctx) => {
    const user = ctx.authUser!;
    try {
      const own = await deps.cashService.getOrCreateEmployeeCashAccount(user);
      const main = await deps.cashService.getBranchMainCashAccount(user.branchId);

      if (own.id === main.id) {
        await ctx.reply('Sizning kassangiz allaqachon filial asosiy kassasi hisoblanadi.');
        return;
      }

      const kb = new InlineKeyboard().text(
        `➡️ ${main.name}ga topshirish`,
        `trf:${own.id}:${main.id}`
      );

      await ctx.reply(
        `🔄 *Pul o‘tkazmalari*\n\nKassangizdan filial umumiy kassasiga naqd pul topshirishingiz mumkin.`,
        { parse_mode: 'Markdown', reply_markup: kb }
      );
    } catch (err) {
      await ctx.reply(formatErrorForUser(err));
    }
  });

  composer.callbackQuery(/^trf:([^:]+):([^:]+)$/, async (ctx) => {
    const fromId = ctx.match[1]!;
    const toId = ctx.match[2]!;
    setPendingStep(ctx.from.id, {
      action: 'TRANSFER_TO_MAIN',
      cashAccountId: fromId,
      toAccountId: toId,
    });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      'O‘tkaziladigan summa va izohni kiriting (masalan: `500000 Kassa topshirildi`):\nBekor qilish uchun /cancel yuboring.',
      { parse_mode: 'Markdown' }
    );
  });

  // 🕒 Kun yakuni
  composer.hears(MENU_LABELS.DAILY_CLOSING, async (ctx) => {
    const user = ctx.authUser!;
    try {
      const own = await deps.cashService.getOrCreateEmployeeCashAccount(user);
      const preview = await deps.dailyClosingService.previewClosing(user, own.id);

      const kb = new InlineKeyboard().text(
        '✅ Amaldagi qoldiqni kiritish va yopish',
        `close:${own.id}`
      );

      const previewLines: string[] = [
        `💰 *KASSADA BO‘LISHI KERAK: ${formatUzs(preview.expectedBalance)}*\n`,
        `🕒 *Kun yakuni (oldindan hisob-kitob)*`,
      ];
      if (preview.openingBalance.gt(ZERO)) {
        previewLines.push(`• Boshlang‘ich qoldiq: ${formatUzs(preview.openingBalance)}`);
      }
      previewLines.push(
        `• ➕ Naqd tushum: ${formatUzs(preview.cashRevenue.minus(preview.refundsOut))}`
      );
      if (preview.cashInflows.gt(ZERO)) {
        previewLines.push(`• ➕ Kirimlar: ${formatUzs(preview.cashInflows)}`);
      }
      if (preview.cashExpenses.gt(ZERO)) {
        previewLines.push(`• ➖ Xarajatlar: ${formatUzs(preview.cashExpenses)}`);
      }
      if (preview.transfersOut.gt(ZERO)) {
        previewLines.push(`• ➖ O‘tkazmalar: ${formatUzs(preview.transfersOut)}`);
      }
      previewLines.push(`• 💳 Click tushumi: ${formatUzs(preview.clickRevenue)}`);

      await ctx.reply(previewLines.join('\n'), {
        parse_mode: 'Markdown',
        reply_markup: kb,
      });
    } catch (err) {
      await ctx.reply(formatErrorForUser(err));
    }
  });

  composer.callbackQuery(/^close:(.+)$/, async (ctx) => {
    const cashAccountId = ctx.match[1]!;
    setPendingStep(ctx.from.id, { action: 'DAILY_CLOSING_SUBMIT', cashAccountId });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      'Sanalgan amaldagi naqd pul summasini kiriting (agar farq bo‘lsa, izoh ham yozing, masalan: `450000` yoki `445000 Qaytim yetmadi`):\nBekor qilish uchun /cancel yuboring.',
      { parse_mode: 'Markdown' }
    );
  });

  composer.callbackQuery(/^close_rev:(APPROVED|REJECTED):(.+)$/, requireRole('ADMIN'), async (ctx) => {
    const decision = ctx.match[1] as 'APPROVED' | 'REJECTED';
    const closingId = ctx.match[2]!;
    const adminUser = ctx.authUser!;
    try {
      const updated = await deps.dailyClosingService.reviewClosing(
        adminUser,
        closingId,
        decision
      );
      await ctx.answerCallbackQuery({
        text: decision === 'APPROVED' ? 'Qabul qilindi!' : 'Rad etildi!',
      });

      const statusText =
        decision === 'APPROVED'
          ? `✅ *QABUL QILINDI* (${adminUser.fullName})\n• Amaldagi summa: ${formatUzs(updated.actualBalance)}`
          : `❌ *RAD ETILDI / QAYTA TEKSHIRISH* (${adminUser.fullName})`;

      await ctx.reply(statusText, { parse_mode: 'Markdown' });

      // Notify the employee who submitted the closing
      try {
        const users = await deps.userService.listBranchUsers(adminUser);
        const emp = users.find((u) => u.id === updated.employeeId);
        if (emp && emp.telegramId !== adminUser.telegramId) {
          await ctx.api.sendMessage(
            emp.telegramId.toString(),
            decision === 'APPROVED'
              ? `✅ *Kunlik kassa hisobotingiz QABUL QILINDI!*\n` +
                  `👑 Tasdiqladi: *${adminUser.fullName}*\n` +
                  `💵 Summa: ${formatUzs(updated.actualBalance)}`
              : `❌ *Kunlik kassa hisobotingiz rad etildi!*\n` +
                  `👑 Administrator: *${adminUser.fullName}*\n` +
                  `Iltimos, kassani qayta tekshiring.`,
            { parse_mode: 'Markdown' }
          );
        }
      } catch {
        // Non-fatal if employee notification fails
      }
    } catch (err) {
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
      await ctx.reply(formatErrorForUser(err));
    }
  });

  composer.command('cancel', async (ctx) => {
    if (ctx.from) {
      clearPendingStep(ctx.from.id);
    }
    await ctx.reply('Amal bekor qilindi.');
  });

  // Handle text input for active step
  const ACCOUNTING_ACTIONS = new Set<PendingActionType>([
    'PAYMENT_CASH_COD',
    'PAYMENT_CASH_DELIVERY',
    'PAYMENT_CASH_SERVICE',
    'PAYMENT_CLICK_COD',
    'PAYMENT_CLICK_DELIVERY',
    'PAYMENT_CLICK_SERVICE',
    'EXPENSE_BRANCH_CASH',
    'EXPENSE_PERSONAL',
    'TRANSFER_TO_MAIN',
    'DAILY_CLOSING_SUBMIT',
    'CASH_OPENING_BALANCE',
    'CASH_MANUAL_INFLOW',
    'CLICK_RECONCILE',
    'DEBT_CREATE',
    'DEBT_PAY_INSTALLMENT',
  ]);

  composer.on('message:text', async (ctx, next) => {
    const step = getPendingStep(ctx.from.id);

    // 1-second quick shortcuts when no wizard step is active: "-25 taksi" or "+50 qaytim"
    if (!step) {
      const raw = ctx.message.text.trim();
      const quickMatch = raw.match(/^([+-])\s*(\d+(?:\.\d{1,2})?)\s+(.+)$/);
      if (quickMatch) {
        const sign = quickMatch[1]!;
        const amt = expandShortSum(quickMatch[2]!);
        const desc = quickMatch[3]!.trim();
        const user = ctx.authUser!;

        try {
          const own = await deps.cashService.getOrCreateEmployeeCashAccount(user);
          if (sign === '-') {
            const [category = 'Boshqa', ...rest] = desc.split(/\s+/).filter(Boolean);
            const expense = await deps.expenseService.recordExpense(user, {
              amount: amt,
              category,
              source: 'BRANCH_CASH',
              paymentMethod: 'CASH',
              cashAccountId: own.id,
              note: rest.join(' ') || desc,
            });
            const expectedStr = await notifyCashBalanceUpdate({
              api: ctx.api,
              actor: user,
              userService: deps.userService,
              cashService: deps.cashService,
              cashAccountId: own.id,
              actionLabel: `-${formatUzs(expense.amount)} (Tez xarajat: ${desc})`,
            });
            await ctx.reply(
              `⚡ *Tez xarajat saqlandi:* -${formatUzs(expense.amount)} (${desc})` +
                (expectedStr ? `\n💵 Kassada bo‘lishi kerak: *${expectedStr}*` : ''),
              {
                parse_mode: 'Markdown',
                reply_markup: new InlineKeyboard().text(
                  '📸 Chek rasmini yuklash',
                  `exp_photo:${expense.id}`
                ),
              }
            );
            return;
          }

          const tx = await deps.cashService.recordManualInflow(user, {
            cashAccountId: own.id,
            amount: amt,
            note: desc,
          });
          const expectedStr = await notifyCashBalanceUpdate({
            api: ctx.api,
            actor: user,
            userService: deps.userService,
            cashService: deps.cashService,
            cashAccountId: own.id,
            actionLabel: `+${formatUzs(tx.amount)} (Tez kirim: ${desc})`,
          });
          await ctx.reply(
            `⚡ *Tez kirim saqlandi:* +${formatUzs(tx.amount)} (${desc})` +
              (expectedStr ? `\n💵 Kassada bo‘lishi kerak: *${expectedStr}*` : ''),
            { parse_mode: 'Markdown' }
          );
          return;
        } catch (err) {
          await ctx.reply(formatErrorForUser(err));
          return;
        }
      }

      await next();
      return;
    }

    if (!ACCOUNTING_ACTIONS.has(step.action)) {
      await next();
      return;
    }

    const user = ctx.authUser!;
    const text = ctx.message.text;

    try {
      if (step.action === 'DEBT_CREATE') {
        const parts = text.split(/\s+/);
        const totalAmt = expandShortSum(parts[0] ?? '');
        const paidAmt = expandShortSum(parts[1] ?? '');
        const title = parts.slice(2).join(' ').trim();
        if (!/^\d+(\.\d{1,2})?$/.test(totalAmt) || !/^\d+(\.\d{1,2})?$/.test(paidAmt) || title.length < 2) {
          throw new Error('INVALID_INPUT: Format: JamiSumma BerilganSumma Sabab (masalan: 40 25 Taksi)');
        }
        const debt = await deps.debtService.createDebt(user, {
          title,
          totalAmount: totalAmt,
          initialPaidAmount: paidAmt,
        });
        clearPendingStep(ctx.from.id);
        const rem = toDecimal(debt.totalAmount).minus(toDecimal(debt.paidAmount));
        const expectedStr =
          Number(paidAmt) > 0
            ? await notifyCashBalanceUpdate({
                api: ctx.api,
                actor: user,
                userService: deps.userService,
                cashService: deps.cashService,
                actionLabel: `-${formatUzs(paidAmt)} (Qarz: ${debt.title})`,
              })
            : '';
        await ctx.reply(
          `✅ *Qarz saqlandi!*\n` +
            `• Nomi: ${debt.title}\n` +
            `• Jami: ${formatUzs(debt.totalAmount)}\n` +
            `• Berildi: ${formatUzs(debt.paidAmount)}\n` +
            `• *Qoldi:* ${formatUzs(rem)}` +
            (expectedStr ? `\n• 💵 Kassada bo‘lishi kerak: *${expectedStr}*` : ''),
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (step.action === 'DEBT_PAY_INSTALLMENT' && step.debtId) {
        const { amount: payAmt, note: payNote } = parseAmountAndNote(text);
        const updated = await deps.debtService.payInstallment(user, {
          debtId: step.debtId,
          payAmount: payAmt,
          note: payNote || undefined,
        });
        clearPendingStep(ctx.from.id);
        const rem = toDecimal(updated.totalAmount).minus(toDecimal(updated.paidAmount));
        const expectedStr = await notifyCashBalanceUpdate({
          api: ctx.api,
          actor: user,
          userService: deps.userService,
          cashService: deps.cashService,
          actionLabel: `-${formatUzs(payAmt)} (Qarz to‘lovi: ${updated.title})`,
        });
        await ctx.reply(
          `✅ *Qarz to‘lovi saqlandi!*\n` +
            `• Nomi: ${updated.title}\n` +
            `• To‘landi: ${formatUzs(payAmt)}\n` +
            `• *Qoldi:* ${formatUzs(rem)}` +
            (expectedStr ? `\n• 💵 Kassada bo‘lishi kerak: *${expectedStr}*` : ''),
          { parse_mode: 'Markdown' }
        );
        return;
      }

      const { amount, note } = parseAmountAndNote(text);

      if (step.action.startsWith('PAYMENT_')) {
        const method: PaymentMethod = step.action.includes('CLICK') ? 'CLICK' : 'CASH';
        let category: PaymentCategory = 'PARCEL_COD';
        if (step.action.endsWith('_DELIVERY')) category = 'DELIVERY_FEE';
        if (step.action.endsWith('_SERVICE')) category = 'SERVICE_FEE';

        const payment = await deps.paymentService.recordPayment(user, {
          amount,
          method,
          category,
          note: note || undefined,
        });
        clearPendingStep(ctx.from.id);
        let cashLine = '';
        if (payment.method === 'CASH') {
          const expectedStr = await notifyCashBalanceUpdate({
            api: ctx.api,
            actor: user,
            userService: deps.userService,
            cashService: deps.cashService,
            actionLabel: `+${formatUzs(payment.amount)} (To‘lov: ${payment.category})`,
          });
          if (expectedStr) {
            cashLine = `\n• 💵 Kassada bo‘lishi kerak: ${expectedStr}`;
          }
        }
        await ctx.reply(
          `✅ To‘lov saqlandi!\n• Summa: ${formatUzs(payment.amount)}\n• Usul: ${payment.method}\n• Kategoriya: ${payment.category}${cashLine}` +
            (payment.method === 'CLICK'
              ? '\n\n_Navbat bo‘lsa keyinroq **💰 To‘lovlar → 📸 Rasmi yo‘q Click to‘lovlar** orqali yuklashingiz mumkin._'
              : ''),
          {
            parse_mode: 'Markdown',
            reply_markup:
              payment.method === 'CLICK'
                ? new InlineKeyboard().text('📸 Click cheki rasmini yuklash', `clk_photo:${payment.id}`)
                : undefined,
          }
        );
        return;
      }

      if (step.action === 'CLICK_TAXI_CASH_OUT' && step.parcelCode) {
        const own = await deps.cashService.getOrCreateEmployeeCashAccount(user);
        const expense = await deps.expenseService.recordExpense(user, {
          amount,
          category: 'Ichki magistral taksi',
          source: 'BRANCH_CASH',
          paymentMethod: 'CASH',
          cashAccountId: own.id,
          note: `Zakas #${step.parcelCode} taksi (mijoz Click orqali tashlagan)${note ? ` — ${note}` : ''}`,
        });
        clearPendingStep(ctx.from.id);
        const expectedStr = await notifyCashBalanceUpdate({
          api: ctx.api,
          actor: user,
          userService: deps.userService,
          cashService: deps.cashService,
          cashAccountId: own.id,
          actionLabel: `-${formatUzs(expense.amount)} (Taksi #${step.parcelCode})`,
        });
        await ctx.reply(
          `✅ *Shopirga berilgan taksi puli kassadan ayrildi!*\n` +
            `• Zakas ID: \`${step.parcelCode}\`\n` +
            `• Summa: ${formatUzs(expense.amount)}\n` +
            `• Turi: Ichki magistral taksi` +
            (expectedStr ? `\n• 💵 Kassada bo‘lishi kerak: *${expectedStr}*` : ''),
          {
            parse_mode: 'Markdown',
            reply_markup: new InlineKeyboard().text('↩️ Bekor qilish (Xato)', `exp_del:${expense.id}`),
          }
        );
        return;
      }

      if (step.action === 'EXPENSE_BRANCH_CASH' || step.action === 'EXPENSE_PERSONAL') {
        const [parsedCat = 'Prochi rasxod', ...rest] = note.split(/\s+/).filter(Boolean);
        const category = step.expenseCategory ?? parsedCat;
        const finalNote = step.expenseCategory
          ? note || step.expenseCategory
          : rest.join(' ') || note || undefined;
        const expense = await deps.expenseService.recordExpense(user, {
          amount,
          category,
          source: step.action === 'EXPENSE_PERSONAL' ? 'EMPLOYEE_PERSONAL' : 'BRANCH_CASH',
          paymentMethod: 'CASH',
          cashAccountId: step.cashAccountId,
          note: finalNote,
        });
        clearPendingStep(ctx.from.id);
        const expectedStr =
          !expense.isPersonalDebt && step.cashAccountId
            ? await notifyCashBalanceUpdate({
                api: ctx.api,
                actor: user,
                userService: deps.userService,
                cashService: deps.cashService,
                cashAccountId: step.cashAccountId,
                actionLabel: `-${formatUzs(expense.amount)} (Xarajat: ${expense.category})`,
              })
            : '';
        await ctx.reply(
          `✅ Xarajat qayd etildi!\n• Summa: ${formatUzs(expense.amount)}\n• Turi: ${expense.category}\n• Manba: ${expense.isPersonalDebt ? 'Shaxsiy mablag‘ (qarzdorlik)' : 'Filial kassasi'}` +
            (expectedStr ? `\n• 💵 Kassada bo‘lishi kerak: ${expectedStr}` : ''),
          {
            reply_markup: new InlineKeyboard().text(
              '📸 Chek rasmini yuklash',
              `exp_photo:${expense.id}`
            ),
          }
        );
        return;
      }

      if (step.action === 'TRANSFER_TO_MAIN' && step.cashAccountId && step.toAccountId) {
        const trf = await deps.cashService.transferCash(user, {
          fromAccountId: step.cashAccountId,
          toAccountId: step.toAccountId,
          amount,
          note: note || undefined,
        });
        clearPendingStep(ctx.from.id);
        const expectedStr = await notifyCashBalanceUpdate({
          api: ctx.api,
          actor: user,
          userService: deps.userService,
          cashService: deps.cashService,
          cashAccountId: step.cashAccountId,
          actionLabel: `-${formatUzs(trf.amount)} (O‘tkazma: ${trf.transferRef})`,
        });
        await ctx.reply(
          `✅ Pul o‘tkazmasi bajarildi!\n• Summa: ${formatUzs(trf.amount)}\n• ID: ${trf.transferRef}` +
            (expectedStr ? `\n• 💵 Kassangizda qoldiq: ${expectedStr}` : '')
        );
        return;
      }

      if (step.action === 'CLICK_RECONCILE') {
        const range = getDayRange(new Date());
        const summary = await deps.paymentService.getClickSummary(user, range, amount);
        clearPendingStep(ctx.from.id);

        const diffText = summary.discrepancyAmount.eq(ZERO)
          ? '✅ To‘g‘ri chiqdi! (Farq: 0 so‘m)'
          : summary.discrepancyAmount.gt(ZERO)
            ? `⚠️ Click ilovasida *${formatUzs(summary.discrepancyAmount)}* ko‘proq (ba’zi Click to‘lovlar botga kiritilmagan bo‘lishi mumkin)`
            : `⚠️ Botda *${formatUzs(summary.discrepancyAmount.abs())}* ko‘proq (ortiqcha kiritilgan yoki qaytarilgan bo‘lishi mumkin)`;

        await ctx.reply(
          `💳 *Click solishtirish natijasi (Bugun)*\n\n` +
            `• Botdagi Click sof tushumi: ${formatUzs(summary.netClickRevenue)}\n` +
            `• Click ilovasidagi summa: ${formatUzs(amount)}\n` +
            `• Tafovut: ${diffText}`,
          { parse_mode: 'Markdown' }
        );
        return;
      }

      if (step.action === 'CASH_OPENING_BALANCE' && step.cashAccountId) {
        const tx = await deps.cashService.recordOpeningBalance(user, {
          cashAccountId: step.cashAccountId,
          amount,
          note: note || undefined,
        });
        clearPendingStep(ctx.from.id);
        const expectedStr = await notifyCashBalanceUpdate({
          api: ctx.api,
          actor: user,
          userService: deps.userService,
          cashService: deps.cashService,
          cashAccountId: step.cashAccountId,
          actionLabel: `🌅 Boshlang‘ich qoldiq: +${formatUzs(tx.amount)}`,
        });
        await ctx.reply(
          `✅ Boshlang‘ich qoldiq kiritildi: ${formatUzs(tx.amount)}` +
            (expectedStr ? `\n💵 Kassada bo‘lishi kerak: ${expectedStr}` : '')
        );
        return;
      }

      if (step.action === 'CASH_MANUAL_INFLOW' && step.cashAccountId) {
        const tx = await deps.cashService.recordManualInflow(user, {
          cashAccountId: step.cashAccountId,
          amount,
          note: note || 'Qo‘lda kiritilgan kirim',
        });
        clearPendingStep(ctx.from.id);
        const expectedStr = await notifyCashBalanceUpdate({
          api: ctx.api,
          actor: user,
          userService: deps.userService,
          cashService: deps.cashService,
          cashAccountId: step.cashAccountId,
          actionLabel: `➕ Kassaga kirim: +${formatUzs(tx.amount)}`,
        });
        await ctx.reply(
          `✅ Kassaga kirim qo‘shildi: ${formatUzs(tx.amount)}` +
            (expectedStr ? `\n💵 Kassada bo‘lishi kerak: ${expectedStr}` : '')
        );
        return;
      }

      if (step.action === 'DAILY_CLOSING_SUBMIT' && step.cashAccountId) {
        const closing = await deps.dailyClosingService.submitClosing(user, {
          cashAccountId: step.cashAccountId,
          actualBalance: amount,
          employeeNote: note || undefined,
        });
        clearPendingStep(ctx.from.id);

        const diffText = closing.shortageAmount.gt(ZERO)
          ? `⚠️ Kamomad: ${formatUzs(closing.shortageAmount)}`
          : closing.surplusAmount.gt(ZERO)
            ? `ℹ️ Ortiqcha pul: ${formatUzs(closing.surplusAmount)}`
            : `✅ To‘g‘ri chiqdi (farq: 0 so‘m)`;

        const bossLines: string[] = [
          `💰 *KASSADA BO‘LISHI KERAK: ${formatUzs(closing.expectedBalance)}*`,
          `💵 *SANALGAN AMALDAGI PUL: ${formatUzs(closing.actualBalance)}*`,
          `⚖️ *NATIJA:* ${diffText}\n`,
          `📋 *KUNLIK KASSA HISOBOTI* (${closing.closingDate.toISOString().slice(0, 10)})`,
          `👤 Xodim: *${user.fullName}*`,
        ];
        if (closing.openingBalance.gt(ZERO)) {
          bossLines.push(`• Boshlang‘ich qoldiq: ${formatUzs(closing.openingBalance)}`);
        }
        bossLines.push(
          `• ➕ Naqd tushum: ${formatUzs(closing.cashRevenue.minus(closing.refundsOut))}`
        );
        if (closing.cashInflows.gt(ZERO)) {
          bossLines.push(`• ➕ Kirimlar: ${formatUzs(closing.cashInflows)}`);
        }
        if (closing.cashExpenses.gt(ZERO)) {
          bossLines.push(`• ➖ Naqd xarajatlar: ${formatUzs(closing.cashExpenses)}`);
        }
        if (closing.transfersOut.gt(ZERO)) {
          bossLines.push(`• ➖ Topshirilgan/o‘tkazilgan: ${formatUzs(closing.transfersOut)}`);
        }
        bossLines.push(`• 💳 Click tushumi (kompaniya hisobida): ${formatUzs(closing.clickRevenue)}`);
        if (closing.employeeNote) {
          bossLines.push(`📝 Izoh: ${closing.employeeNote}`);
        }
        const bossReportText = bossLines.join('\n');

        const hasDiff = closing.shortageAmount.gt(ZERO) || closing.surplusAmount.gt(ZERO);
        await ctx.reply(
          `${bossReportText}\n\n_Ushbu hisobotni boshliqqa uzatishingiz mumkin. Administratorlarga ham yuborildi._`,
          {
            parse_mode: 'Markdown',
            reply_markup: hasDiff
              ? new InlineKeyboard().text('🤖 Kamomad sababini AI bilan tekshirish', 'ai:discrepancy')
              : undefined,
          }
        );

        // Notify active branch admins automatically (except self)
        const notifiedNames: string[] = [];
        const failedNames: string[] = [];
        try {
          const branchUsers = await deps.userService.listBranchUsers({
            ...user,
            role: 'ADMIN',
          });
          const reviewKb = new InlineKeyboard()
            .text('✅ Qabul qildim', `close_rev:APPROVED:${closing.id}`)
            .text('❌ Rad etish', `close_rev:REJECTED:${closing.id}`);
          if (hasDiff) {
            reviewKb.row().text('🤖 Kamomad sababini AI tekshiruv', 'ai:discrepancy');
          }

          const plainBossText = bossReportText.replace(/\*/g, '');
          for (const admin of branchUsers) {
            if (admin.role === 'ADMIN' && admin.isActive && admin.telegramId !== user.telegramId) {
              try {
                await ctx.api.sendMessage(admin.telegramId.toString(), plainBossText, {
                  reply_markup: reviewKb,
                });
                notifiedNames.push(admin.fullName);
              } catch {
                failedNames.push(admin.fullName);
              }
            }
          }
        } catch {
          // Non-fatal if admin list fails
        }

        if (notifiedNames.length > 0) {
          await ctx.reply(`📤 Tasdiqlash uchun yuborildi: ${notifiedNames.join(', ')}`);
        } else if (failedNames.length > 0) {
          await ctx.reply(
            `⚠️ ${failedNames.join(', ')} ga yuborib bo‘lmadi — u @harajatttt_bot ga /start bosishi kerak.`
          );
        }
        return;
      }
    } catch (err) {
      await ctx.reply(formatErrorForUser(err));
    }
  });

  return composer;
}
