import { Composer, InlineKeyboard } from 'grammy';
import { ParcelRecordPaymentMethod } from '@prisma/client';
import { BotContext } from '../../types/bot';
import { MENU_LABELS } from '../keyboards/main-menu';
import { requireRole } from '../middlewares/rbac';
import { ParcelRecordService } from '../../modules/parcel-records/parcel-record.service';
import { ParcelOcrService } from '../../ai/receipt/parcel-ocr.service';
import { formatUzs, expandShortSum } from '../../accounting/calculations/money';
import { getLogger } from '../../utils/logger';
import { getPendingStep } from '../scenes/conversation-state';
import { CashService } from '../../modules/cash/cash.service';
import { UserService } from '../../modules/users/user.service';
import { ExpenseService } from '../../modules/expenses/expense.service';
import { notifyCashBalanceUpdate } from '../../modules/notifications/cash-alert.helper';
import { sendPhotoToArchiveGroup } from '../../modules/notifications/group-archive.helper';

export interface ParcelRecordOcrDeps {
  parcelOcr: ParcelOcrService;
  botToken: string;
  isConfigured: () => boolean;
}

export interface ParcelRecordCashDeps {
  cashService: CashService;
  userService: UserService;
  expenseService: ExpenseService;
}

interface ZakasWizardState {
  step:
    | 'WAIT_PHOTO'
    | 'WAIT_RUSH_PHOTOS'
    | 'WAIT_CODE'
    | 'WAIT_AMOUNT'
    | 'WAIT_METHOD'
    | 'WAIT_NOTES'
    | 'WAIT_SEARCH_CODE'
    | 'WAIT_CORRECTION';
  draftId?: string;
  photoFileId?: string;
  parcelCode?: string;
  ocrAmount?: string;
  ocrRawAmount?: string;
  ocrHasDelivery?: boolean;
  ocrIsPaid?: boolean;
  ocrRecipientName?: string;
  ocrRecipientPhone?: string;
  autoDeliveryExpenseAmount?: string;
  autoSelfPickup?: boolean;
  amountReceived?: string;
  paymentMethod?: ParcelRecordPaymentMethod;
  createdAt: number;
}

const zakasWizardMap = new Map<number, ZakasWizardState>();
const TTL_MS = 15 * 60 * 1000;

export function clearZakasWizard(userId: number): void {
  zakasWizardMap.delete(userId);
}

function getWizard(userId: number): ZakasWizardState | null {
  const s = zakasWizardMap.get(userId);
  if (!s) return null;
  if (Date.now() - s.createdAt > TTL_MS) {
    zakasWizardMap.delete(userId);
    return null;
  }
  return s;
}

function formatError(err: unknown): string {
  const msg = err instanceof Error ? err.message : 'Noma’lum xatolik yuz berdi.';
  return `❌ ${msg.replace(/^[A-Z_]+:\s*/, '')}`;
}

export function createParcelRecordHandlers(
  service: ParcelRecordService,
  ocrDeps?: ParcelRecordOcrDeps,
  cashDeps?: ParcelRecordCashDeps
): Composer<BotContext> {
  const composer = new Composer<BotContext>();

  // 📦 Yangi zakas qo‘shish
  composer.hears(MENU_LABELS.NEW_PARCEL_RECORD, async (ctx) => {
    const user = ctx.authUser!;
    zakasWizardMap.set(ctx.from!.id, {
      step: 'WAIT_PHOTO',
      createdAt: Date.now(),
    });

    const drafts = await service.listEmployeeDrafts(user);
    const kb = new InlineKeyboard()
      .text('📸 Shoshilinch rejim (keyin to‘ldirish)', 'zk_rush_mode')
      .row()
      .text('🔍 Zakas ID qidirish', 'zk_search_start');
    if (drafts.length > 0) {
      kb.row().text(`⏳ Tugallanmagan zakaslar (${drafts.length} ta)`, 'zk_list_drafts');
    }

    await ctx.reply(
      '📦 *Yangi zakas qo‘shish (1/5)*\n\n' +
        'Iltimos, zakas rasmini yuboring.\n' +
        '_(Tez usul: rasm tagiga `ZK-1024 150000 naqd` deb yozib yuboring. Bekor qilish: /cancel)_',
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery('zk_search_start', async (ctx) => {
    zakasWizardMap.set(ctx.from.id, {
      step: 'WAIT_SEARCH_CODE',
      createdAt: Date.now(),
    });
    await ctx.answerCallbackQuery();
    await ctx.reply('🔍 Qidirilayotgan Zakas ID raqamini kiriting (masalan: `1229810`):', {
      parse_mode: 'Markdown',
    });
  });

  composer.callbackQuery(/^zk_corr_start:(.+)$/, requireRole('ADMIN'), async (ctx) => {
    const code = ctx.match[1]!;
    zakasWizardMap.set(ctx.from.id, {
      step: 'WAIT_CORRECTION',
      parcelCode: code,
      createdAt: Date.now(),
    });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `✏️ *Zakas #${code} to‘lovini tuzatish*\n\n` +
        `Yangi summa, to‘lov turi (\`naqd\` / \`click\` / \`yoq\`) va sababni yozing:\n` +
        `Masalan: \`150 click Adashib naqd yozilgan\`\n` +
        `Yoki bekor qilish uchun: \`0 yoq Mijoz qaytarib berdi\``,
      { parse_mode: 'Markdown' }
    );
  });

  composer.callbackQuery('zk_rush_mode', async (ctx) => {
    zakasWizardMap.set(ctx.from.id, {
      step: 'WAIT_RUSH_PHOTOS',
      createdAt: Date.now(),
    });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      '📸 *Shoshilinch rejim yoqildi!*\n\n' +
        'Endi faqat zakas rasmlarini ketma-ket tashlayvering — hammasi saqlanib turadi.\n' +
        'Bo‘shaganingizda *📦 Yangi zakas qo‘shish → ⏳ Tugallanmagan zakaslar* orqali ID va summasini kiritasiz.\n' +
        '_(To‘xtatish: /cancel)_',
      { parse_mode: 'Markdown' }
    );
  });

  composer.callbackQuery('zk_list_drafts', async (ctx) => {
    const user = ctx.authUser!;
    const drafts = await service.listEmployeeDrafts(user);
    await ctx.answerCallbackQuery();

    if (drafts.length === 0) {
      await ctx.reply('✅ Hozircha tugallanmagan zakaslar yo‘q.');
      return;
    }

    const first = drafts[0]!;
    const kb = new InlineKeyboard().text('✏️ Shu zakasni to‘ldirish', `zk_fill_draft:${first.id}`);
    await ctx.replyWithPhoto(first.photoFileId, {
      caption:
        `⏳ Tugallanmagan zakaslar: ${drafts.length} ta (1-chisi ko‘rsatilmoqda)\n` +
        `🕒 Yuborilgan vaqt: ${first.createdAt.toLocaleString()}`,
      reply_markup: kb,
    });
  });

  composer.callbackQuery(/^zk_fill_draft:(.+)$/, async (ctx) => {
    const draftId = ctx.match[1]!;
    const drafts = await service.listEmployeeDrafts(ctx.authUser!);
    const draft = drafts.find((d) => d.id === draftId);

    if (!draft) {
      await ctx.answerCallbackQuery({ text: 'Bu zakas topilmadi yoki yakunlangan.', show_alert: true });
      return;
    }

    const state: ZakasWizardState = {
      step: 'WAIT_CODE',
      draftId: draft.id,
      photoFileId: draft.photoFileId,
      createdAt: Date.now(),
    };
    zakasWizardMap.set(ctx.from.id, state);
    await ctx.answerCallbackQuery();

    if (ocrDeps && ocrDeps.isConfigured()) {
      try {
        const fileRes = await fetch(
          `https://api.telegram.org/bot${ocrDeps.botToken}/getFile?file_id=${encodeURIComponent(draft.photoFileId)}`
        );
        const fileJson = (await fileRes.json()) as {
          ok: boolean;
          result?: { file_path?: string };
        };
        if (fileJson.ok && fileJson.result?.file_path) {
          const url = `https://api.telegram.org/file/bot${ocrDeps.botToken}/${fileJson.result.file_path}`;
          const imgRes = await fetch(url);
          const imgBuf = Buffer.from(await imgRes.arrayBuffer());
          const dataUrl = `data:image/jpeg;base64,${imgBuf.toString('base64')}`;
          const ocr = await ocrDeps.parcelOcr.extractFromPhotoUrl(dataUrl);
          if (ocr.visibleAmount && /^\d+(\.\d{1,2})?$/.test(ocr.visibleAmount.replace(/[,_\s]/g, ''))) {
            const rawNum = Number(ocr.visibleAmount.replace(/[,_\s]/g, ''));
            state.ocrRawAmount = String(rawNum);
            state.ocrHasDelivery = ocr.hasDeliveryService;
            state.ocrAmount =
              ocr.hasDeliveryService && rawNum >= 25000
                ? String(rawNum - 25000)
                : String(rawNum);
          }
          const detectedId = ocr.parcelCode ?? ocr.trackingNumber;
          if (detectedId) {
            const cleanCode = service.normalizeCode(detectedId);
            const kb = new InlineKeyboard().text(`✅ Ha, shu ID: ${cleanCode}`, `zk_ocr_id:${cleanCode}`);
            await ctx.reply(
              `🤖 *AI rasmdan topdi:*\n• Zakas ID: \`${cleanCode}\`\n` +
                (state.ocrRawAmount
                  ? state.ocrHasDelivery && Number(state.ocrRawAmount) >= 25000
                    ? `• Yorliqdagi narx: ${formatUzs(state.ocrRawAmount)}\n• 🚚 Yetkazib berish: -25 000 so‘m\n• *Sof summa: ${formatUzs(state.ocrAmount!)}*\n`
                    : `• Ko‘ringan summa: ${formatUzs(state.ocrAmount!)}\n`
                  : '') +
                `\nTasdiqlaysizmi yoki boshqa Zakas ID kiriting:`,
              { parse_mode: 'Markdown', reply_markup: kb }
            );
            return;
          }
        }
      } catch (err) {
        getLogger().warn({ err }, 'Draft OCR failed, falling back to manual ID entry');
      }
    }

    await ctx.reply('*2/5.* Zakas ID raqamini kiriting (masalan: `ZK-1024`):', {
      parse_mode: 'Markdown',
    });
  });

  composer.command('cancel', async (ctx, next) => {
    if (ctx.from && zakasWizardMap.has(ctx.from.id)) {
      zakasWizardMap.delete(ctx.from.id);
      await ctx.reply('Zakas kiritish bekor qilindi.');
      return;
    }
    await next();
  });

  // 1-qadam: Rasm qabul qilish (shuningdek: rasm + caption bilan 1-xabarda tez saqlash!)
  composer.on('message:photo', async (ctx, next) => {
    // Do not intercept if user is inside another module's photo step (e.g. Expense receipt)
    if (getPendingStep(ctx.from.id)) {
      await next();
      return;
    }

    const caption = ctx.message.caption?.trim() ?? '';
    const photos = ctx.message.photo;
    const bestPhoto = photos[photos.length - 1];

    const state = getWizard(ctx.from.id);

    // Shoshilinch rejim: faqat rasm tashlash
    if (state && state.step === 'WAIT_RUSH_PHOTOS' && bestPhoto) {
      await service.createDraftRecord(ctx.authUser!, bestPhoto.file_id);
      const drafts = await service.listEmployeeDrafts(ctx.authUser!);
      await ctx.reply(
        `📸 Saqlandi! (Jami tugallanmagan: ${drafts.length} ta)\nKeyingi rasmni tashlang yoki /cancel bosing.`
      );
      return;
    }

    // Fast 1-message mode: Photo + caption like "ZK-1024 150000 naqd", "ZK-1024 0", or just "ZK-1024" (defaults to 0)
    if (caption && bestPhoto) {
      const parts = caption.split(/\s+/);
      const codeToken = parts[0] ?? '';
      const rawAmountToken = parts[1];
      const amountToken = rawAmountToken ? expandShortSum(rawAmountToken) : '0';
      const methodToken = (parts[2] ?? '').toLowerCase();

      const isSingleCodeOnly = parts.length === 1 && /^[A-Za-z0-9_-]{2,32}$/.test(codeToken);
      const isCodeWithAmount = Boolean(codeToken) && /^\d+(\.\d{1,2})?$/.test(amountToken);

      if (isSingleCodeOnly || isCodeWithAmount) {
        const numAmount = Number(amountToken);
        let method: ParcelRecordPaymentMethod = 'NONE';
        if (numAmount > 0) {
          if (methodToken.includes('click') || methodToken.includes('klik')) {
            method = 'CLICK';
          } else {
            method = 'CASH';
          }
        }
        try {
          const record = await service.createParcelRecord(ctx.authUser!, {
            parcelCode: codeToken,
            photoFileId: bestPhoto.file_id,
            amountReceived: amountToken,
            paymentMethod: method,
            notes: parts.slice(3).join(' ') || undefined,
          });
          zakasWizardMap.delete(ctx.from.id);

          let cashLine = '';
          if (method === 'CASH' && cashDeps) {
            const expectedStr = await notifyCashBalanceUpdate({
              api: ctx.api,
              actor: ctx.authUser!,
              userService: cashDeps.userService,
              cashService: cashDeps.cashService,
              actionLabel: `+${formatUzs(record.amountReceived)} (Zakas #${record.parcelCode})`,
            });
            if (expectedStr) {
              cashLine = `\n💵 Kassada bo‘lishi kerak: *${expectedStr}*`;
            }
          }

          await ctx.reply(
            `⚡ *Tezkor zakas saqlandi!*\n` +
              `• ID: \`${record.parcelCode}\`\n` +
              `• Summa: ${formatUzs(record.amountReceived)} (${record.paymentMethod})` +
              cashLine +
              (record.paymentMethod === 'CLICK' && record.paymentId
                ? '\n_Navbat bo‘lsa keyinroq **💰 To‘lovlar → 📸 Rasmi yo‘q Click to‘lovlar** orqali yuklang._'
                : ''),
            {
              parse_mode: 'Markdown',
              reply_markup:
                record.paymentMethod === 'CLICK' && record.paymentId
                  ? new InlineKeyboard().text('📸 Click cheki rasmini yuklash', `clk_photo:${record.paymentId}`)
                  : undefined,
            }
          );
          return;
        } catch (err) {
          await ctx.reply(formatError(err));
          return;
        }
      }
    }

    let activeState = state;
    if (!activeState) {
      // Allow sending a photo directly without clicking "Yangi zakas qo'shish" first
      activeState = {
        step: 'WAIT_PHOTO',
        createdAt: Date.now(),
      };
      zakasWizardMap.set(ctx.from.id, activeState);
    }

    if (activeState.step !== 'WAIT_PHOTO') {
      await next();
      return;
    }

    if (!bestPhoto) {
      await ctx.reply('Rasmni o‘qib bo‘lmadi. Iltimos, qayta yuboring.');
      return;
    }

    activeState.photoFileId = bestPhoto.file_id;
    activeState.step = 'WAIT_CODE';

    // Optional AI OCR (never auto-saves; asks employee for confirmation)
    let ocrNote = '';
    if (!ocrDeps || !ocrDeps.isConfigured()) {
      ocrNote = '\n_(AI OCR o‘chiq: Render Environment da OPENAI_API_KEY kiritilmagan)_';
    } else {
      try {
        const fileRes = await fetch(
          `https://api.telegram.org/bot${ocrDeps.botToken}/getFile?file_id=${encodeURIComponent(bestPhoto.file_id)}`
        );
        const fileJson = (await fileRes.json()) as {
          ok: boolean;
          result?: { file_path?: string };
        };
        if (fileJson.ok && fileJson.result?.file_path) {
          const url = `https://api.telegram.org/file/bot${ocrDeps.botToken}/${fileJson.result.file_path}`;
          const imgRes = await fetch(url);
          const imgBuf = Buffer.from(await imgRes.arrayBuffer());
          const dataUrl = `data:image/jpeg;base64,${imgBuf.toString('base64')}`;
          const ocr = await ocrDeps.parcelOcr.extractFromPhotoUrl(dataUrl);
          activeState.ocrHasDelivery = ocr.hasDeliveryService;
          activeState.ocrIsPaid = ocr.isPaid;
          if (ocr.recipientName) activeState.ocrRecipientName = ocr.recipientName;
          if (ocr.recipientPhone) activeState.ocrRecipientPhone = ocr.recipientPhone;
          if (ocr.isPaid) {
            activeState.ocrRawAmount = '0';
            activeState.ocrAmount = '0';
          } else if (ocr.visibleAmount && /^\d+(\.\d{1,2})?$/.test(ocr.visibleAmount.replace(/[,_\s]/g, ''))) {
            const rawNum = Number(ocr.visibleAmount.replace(/[,_\s]/g, ''));
            activeState.ocrRawAmount = String(rawNum);
            activeState.ocrAmount =
              ocr.hasDeliveryService && rawNum >= 25000
                ? String(rawNum - 25000)
                : String(rawNum);
          }
          const detectedId = ocr.parcelCode ?? ocr.trackingNumber;
          if (detectedId) {
            const cleanCode = service.normalizeCode(detectedId);
            const kb = new InlineKeyboard();
            if (activeState.ocrIsPaid && cleanCode.length <= 24) {
              if (activeState.ocrHasDelivery) {
                kb.text(
                  `🚚 To‘langan (-25k xarajatga)`,
                  `zk_fast:${cleanCode}:NONE:0:25000`
                )
                  .row()
                  .text(
                    `🏃 To‘langan (O‘zi olib ketdi — xarajatsiz)`,
                    `zk_fast:${cleanCode}:NONE:0:0:SELF`
                  )
                  .row();
              } else {
                kb.text(
                  `✅ To‘langan (0 so‘m — saqlash)`,
                  `zk_fast:${cleanCode}:NONE:0:0`
                ).row();
              }
            } else if (activeState.ocrAmount && cleanCode.length <= 24) {
              if (activeState.ocrHasDelivery && Number(activeState.ocrRawAmount) >= 25000) {
                const rawShort = Number(activeState.ocrRawAmount!).toLocaleString('fr-FR').replace(/\u202f/g, ' ');
                const netShort = Number(activeState.ocrAmount).toLocaleString('fr-FR').replace(/\u202f/g, ' ');
                kb.text(
                  `🚚 Naqd ${rawShort} (-25k xarajat)`,
                  `zk_fast:${cleanCode}:CASH:${activeState.ocrRawAmount}:25000`
                )
                  .row()
                  .text(
                    `🚚 Click ${rawShort} (-25k xarajat)`,
                    `zk_fast:${cleanCode}:CLICK:${activeState.ocrRawAmount}:25000`
                  )
                  .row()
                  .text(
                    `🏃 Naqd ${netShort} (O‘zi olib ketdi)`,
                    `zk_fast:${cleanCode}:CASH:${activeState.ocrAmount}:0:SELF`
                  )
                  .row()
                  .text(
                    `🏃 Click ${netShort} (O‘zi olib ketdi)`,
                    `zk_fast:${cleanCode}:CLICK:${activeState.ocrAmount}:0:SELF`
                  )
                  .row()
                  .text(
                    `✅ To‘langan (-25k xarajatga)`,
                    `zk_fast:${cleanCode}:NONE:0:25000`
                  )
                  .row();
              } else {
                kb.text(
                  `💵 Naqd ${formatUzs(activeState.ocrAmount)}`,
                  `zk_fast:${cleanCode}:CASH:${activeState.ocrAmount}:0`
                )
                  .text(
                    `💳 Click ${formatUzs(activeState.ocrAmount)}`,
                    `zk_fast:${cleanCode}:CLICK:${activeState.ocrAmount}:0`
                  )
                  .row();
              }
            }
            kb.text(`✅ Faqat ID: ${cleanCode}`, `zk_ocr_id:${cleanCode}`);
            await ctx.reply(
              `✅ Rasm qabul qilindi.\n\n🤖 *AI rasmdan topdi:*\n` +
                `• Zakas ID: \`${cleanCode}\`\n` +
                (activeState.ocrRecipientPhone || activeState.ocrRecipientName
                  ? `• 📞 Qabul qiluvchi: ${activeState.ocrRecipientName ?? ''} ${activeState.ocrRecipientPhone ? `\`${activeState.ocrRecipientPhone}\`` : ''}\n`
                  : '') +
                (activeState.ocrIsPaid
                  ? `• Holat: ✅ *To‘langan* (mijozdan pul olinmaydi: 0 so‘m)\n` +
                    (activeState.ocrHasDelivery
                      ? `• 🚚 Yetkazib berish: -25 000 so‘m xarajat\n`
                      : '')
                  : activeState.ocrRawAmount
                    ? activeState.ocrHasDelivery && Number(activeState.ocrRawAmount) >= 25000
                      ? `• Yorliqdagi narx: ${formatUzs(activeState.ocrRawAmount)}\n• 🚚 Yetkazib berish: -25 000 so‘m\n• 🏃 *O‘zi olib ketdi (25k kam): ${formatUzs(activeState.ocrAmount!)}*\n`
                      : `• Ko‘ringan summa: ${formatUzs(activeState.ocrAmount!)}\n`
                    : '') +
                `\n1 bosishda saqlang yoki ID ni tasdiqlang:`,
              { parse_mode: 'Markdown', reply_markup: kb }
            );
            return;
          }
          ocrNote = '\n_(AI rasmdan ID ni aniqlay olmadi — qo‘lda kiriting)_';
        }
      } catch (err) {
        getLogger().warn({ err }, 'Parcel AI OCR failed, falling back to manual ID entry');
        const shortErr = err instanceof Error ? err.message.slice(0, 80) : 'OCR xatosi';
        ocrNote = `\n_(AI OCR ishlamadi: ${shortErr})_`;
      }
    }

    await ctx.reply(
      `✅ Rasm qabul qilindi.${ocrNote}\n\n*2/5.* Zakas ID raqamini kiriting (masalan: \`1229810\`):`,
      { parse_mode: 'Markdown' }
    );
  });

  composer.callbackQuery(/^zk_ocr_exp:(\d+(?:\.\d{1,2})?):(.+)$/, async (ctx) => {
    if (!cashDeps) {
      await ctx.answerCallbackQuery({ text: 'Xarajat servisi ulanmagan.', show_alert: true });
      return;
    }
    const amt = ctx.match[1]!;
    const code = ctx.match[2]!;
    const user = ctx.authUser!;
    try {
      const own = await cashDeps.cashService.getOrCreateEmployeeCashAccount(user);
      const expense = await cashDeps.expenseService.recordExpense(user, {
        amount: amt,
        category: 'Yetkazib berish',
        source: 'BRANCH_CASH',
        paymentMethod: 'CASH',
        cashAccountId: own.id,
        note: `Zakas #${code} yetkazib berish`,
      });
      const expectedStr = await notifyCashBalanceUpdate({
        api: ctx.api,
        actor: user,
        userService: cashDeps.userService,
        cashService: cashDeps.cashService,
        cashAccountId: own.id,
        actionLabel: `-${formatUzs(expense.amount)} (Yetkazib berish #${code})`,
      });
      await ctx.answerCallbackQuery({ text: 'Xarajatga minus qilindi!' });
      await ctx.reply(
        `✅ *Yetkazib berish xarajati minus qilindi!*\n` +
          `• Zakas ID: \`${code}\`\n` +
          `• Summa: ${formatUzs(expense.amount)}` +
          (expectedStr ? `\n• 💵 Kassada bo‘lishi kerak: *${expectedStr}*` : ''),
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
      await ctx.reply(formatError(err));
    }
  });

  composer.callbackQuery(/^zk_ocr_id:(.+)$/, async (ctx) => {
    const state = getWizard(ctx.from.id);
    if (!state || state.step !== 'WAIT_CODE') {
      await ctx.answerCallbackQuery({ text: 'Jarayon eskirgan.' });
      return;
    }
    const candidate = ctx.match[1]!;
    try {
      const dup = await service.checkDuplicate(ctx.authUser!, candidate);
      if (dup.isDuplicate) {
        await ctx.answerCallbackQuery({ text: 'Bu zakas ID avval kiritilgan!', show_alert: true });
        await ctx.reply(
          '⚠️ Bu zakas ID avval ro‘yxatga olingan.\nIltimos, boshqa Zakas ID kiriting yoki /cancel bosing.'
        );
        return;
      }
      state.parcelCode = service.normalizeCode(candidate);
      state.step = 'WAIT_AMOUNT';
      await ctx.answerCallbackQuery({ text: 'Tasdiqlandi!' });

      const kb = new InlineKeyboard();
      if (state.ocrAmount) {
        if (state.ocrHasDelivery && state.ocrRawAmount && Number(state.ocrRawAmount) >= 25000) {
          kb.text(
            `🚚 ${formatUzs(state.ocrRawAmount)} (25 000 xarajatga → sof ${formatUzs(state.ocrAmount)})`,
            `zk_amt_deliv:${state.ocrRawAmount}:25000`
          ).row();
        }
        const label =
          state.ocrHasDelivery && state.ocrRawAmount && Number(state.ocrRawAmount) >= 25000
            ? `🏃 ${formatUzs(state.ocrAmount)} (O‘zi olib ketdi, xarajatsiz)`
            : `🤖 ${formatUzs(state.ocrAmount)}`;
        kb.text(label, `zk_amt:${state.ocrAmount}`).row();
      }
      kb.text('⏭ To‘lovsiz (0)', 'zk_amt:0')
        .text('15 000', 'zk_amt:15000')
        .text('25 000', 'zk_amt:25000')
        .row()
        .text('50 000', 'zk_amt:50000')
        .text('100 000', 'zk_amt:100000');

      await ctx.reply(
        `✅ Zakas ID: \`${state.parcelCode}\`\n\n*3/5.* Qabul qilingan summani tanlang yoki yozing:`,
        { parse_mode: 'Markdown', reply_markup: kb }
      );
    } catch (err) {
      await ctx.reply(formatError(err));
    }
  });

  composer.callbackQuery(/^zk_amt_deliv:(\d+(?:\.\d{1,2})?):(\d+(?:\.\d{1,2})?)$/, async (ctx) => {
    const state = getWizard(ctx.from.id);
    if (!state || state.step !== 'WAIT_AMOUNT') {
      await ctx.answerCallbackQuery({ text: 'Jarayon eskirgan.' });
      return;
    }
    state.amountReceived = ctx.match[1]!;
    state.autoDeliveryExpenseAmount = ctx.match[2]!;
    state.step = 'WAIT_METHOD';
    await ctx.answerCallbackQuery();

    const kb = new InlineKeyboard()
      .text('💵 Naqd', 'zk_pay:CASH')
      .text('💳 Click', 'zk_pay:CLICK');

    await ctx.reply(
      `Summa: *${formatUzs(state.amountReceived)}* (saqlanganda *${formatUzs(state.autoDeliveryExpenseAmount)}* xarajatga rasm bilan yoziladi)\n\n*4/5.* To‘lov turini tanlang:`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery(/^zk_amt:(\d+(?:\.\d{1,2})?)$/, async (ctx) => {
    const state = getWizard(ctx.from.id);
    if (!state || state.step !== 'WAIT_AMOUNT') {
      await ctx.answerCallbackQuery({ text: 'Jarayon eskirgan.' });
      return;
    }
    const amt = ctx.match[1]!;
    state.amountReceived = amt;
    state.autoDeliveryExpenseAmount = undefined;
    state.autoSelfPickup = Boolean(
      state.ocrHasDelivery &&
        state.ocrRawAmount &&
        Number(state.ocrRawAmount) >= 25000 &&
        Number(amt) > 0 &&
        Number(amt) < Number(state.ocrRawAmount)
    );
    await ctx.answerCallbackQuery();

    if (Number(amt) === 0) {
      state.paymentMethod = 'NONE';
      state.step = 'WAIT_NOTES';
      const kb = new InlineKeyboard().text('⏭ O‘tkazib yuborish', 'zk_skip_notes');
      await ctx.reply(
        'Summa `0` (to‘lov yo‘q).\n\n*5/5.* Izoh kiriting (ixtiyoriy):',
        { parse_mode: 'Markdown', reply_markup: kb }
      );
      return;
    }

    state.step = 'WAIT_METHOD';
    const kb = new InlineKeyboard()
      .text('💵 Naqd', 'zk_pay:CASH')
      .text('💳 Click', 'zk_pay:CLICK');

    await ctx.reply(`Summa: *${formatUzs(amt)}*\n\n*4/5.* To‘lov turini tanlang:`, {
      parse_mode: 'Markdown',
      reply_markup: kb,
    });
  });

  // 4-qadam: To‘lov turini tanlash
  composer.callbackQuery(/^zk_pay:(CASH|CLICK|NONE)$/, async (ctx) => {
    const state = getWizard(ctx.from.id);
    if (!state || state.step !== 'WAIT_METHOD') {
      await ctx.answerCallbackQuery({ text: 'Jarayon eskirgan. Qaytadan boshlang.' });
      return;
    }

    const method = ctx.match[1] as ParcelRecordPaymentMethod;
    if (Number(state.amountReceived ?? 0) > 0 && method === 'NONE') {
      await ctx.answerCallbackQuery({
        text: 'Summa 0 dan katta. Naqd yoki Click tanlang.',
        show_alert: true,
      });
      return;
    }

    state.paymentMethod = method;
    state.step = 'WAIT_NOTES';
    await ctx.answerCallbackQuery();

    const kb = new InlineKeyboard().text('⏭ O‘tkazib yuborish', 'zk_skip_notes');
    await ctx.reply(
      '*5/5.* Izoh kiriting (ixtiyoriy):',
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  const finalizeZakasRecord = async (
    ctx: BotContext,
    params: {
      parcelCode: string;
      photoFileId: string;
      draftId?: string;
      amountReceived: string;
      paymentMethod: ParcelRecordPaymentMethod;
      autoDelivExp?: string;
      recipientName?: string;
      recipientPhone?: string;
      notes?: string;
    }
  ) => {
    const user = ctx.authUser!;
    const record = params.draftId
      ? await service.completeDraftRecord(user, {
          draftId: params.draftId,
          parcelCode: params.parcelCode,
          amountReceived: params.amountReceived,
          paymentMethod: params.paymentMethod,
          notes: params.notes,
        })
      : await service.createParcelRecord(user, {
          parcelCode: params.parcelCode,
          photoFileId: params.photoFileId,
          amountReceived: params.amountReceived,
          paymentMethod: params.paymentMethod,
          recipientName: params.recipientName,
          recipientPhone: params.recipientPhone,
          notes: params.notes,
        });

    let expLine = '';
    if (params.autoDelivExp && Number(params.autoDelivExp) > 0 && cashDeps) {
      const own = await cashDeps.cashService.getOrCreateEmployeeCashAccount(user);
      await cashDeps.expenseService.recordExpense(user, {
        amount: params.autoDelivExp,
        category: 'Yetkazib berish',
        source: 'BRANCH_CASH',
        paymentMethod: 'CASH',
        cashAccountId: own.id,
        note: `Zakas #${record.parcelCode} yetkazib berish`,
        receiptFileId: params.photoFileId,
      });
      expLine = `\n• 🧾 Xarajatga yozildi: -${formatUzs(params.autoDelivExp)} (Yetkazib berish, rasm bilan)`;
    }

    let cashLine = '';
    if ((record.paymentMethod === 'CASH' || Boolean(expLine)) && cashDeps) {
      const expectedStr = await notifyCashBalanceUpdate({
        api: ctx.api,
        actor: user,
        userService: cashDeps.userService,
        cashService: cashDeps.cashService,
        actionLabel: `+${formatUzs(record.amountReceived)} (Zakas #${record.parcelCode})${expLine ? ` / -${formatUzs(params.autoDelivExp!)} xarajat` : ''}`,
      });
      if (expectedStr) {
        cashLine = `\n• 💵 Kassada bo‘lishi kerak: *${expectedStr}*`;
      }
    }

    const kb = new InlineKeyboard();
    if (record.paymentMethod === 'CLICK' && record.paymentId) {
      kb.text('📸 Click cheki rasmini yuklash', `clk_photo:${record.paymentId}`).row();
    }
    if (record.paymentMethod === 'CLICK' || record.paymentMethod === 'CASH') {
      kb.text('🚕 Shopirga naqd berildi (Taksi)', `clk_taxi:${record.parcelCode}`).row();
    }
    kb.text('↩️ Bekor qilish (Xato)', `zk_cancel:${record.parcelCode}`);

    await ctx.reply(
      `✅ *Zakas muvaffaqiyatli ro‘yxatga olindi!*\n\n` +
        `• Zakas ID: \`${record.parcelCode}\`\n` +
        `• Summa: ${formatUzs(record.amountReceived)}\n` +
        `• To‘lov turi: ${record.paymentMethod}\n` +
        (record.recipientPhone || record.recipientName
          ? `• 📞 Qabul qiluvchi: ${record.recipientName ?? ''} ${record.recipientPhone ? `\`${record.recipientPhone}\`` : ''}\n`
          : '') +
        (record.notes ? `• Izoh: ${record.notes}\n` : '') +
        `• Xodim: ${user.fullName}` +
        expLine +
        cashLine,
      { parse_mode: 'Markdown', reply_markup: kb }
    );

    const tashkentTime = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Tashkent',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
    sendPhotoToArchiveGroup({
      api: ctx.api,
      branchId: user.branchId,
      photoFileId: params.photoFileId,
      caption:
        `📦 *ZAKAS #${record.parcelCode}*\n` +
        `• Summa: ${formatUzs(record.amountReceived)} (${record.paymentMethod})\n` +
        (record.recipientPhone || record.recipientName
          ? `• 📞 Tel: ${record.recipientName ?? ''} ${record.recipientPhone ?? ''}\n`
          : '') +
        `• Xodim: ${user.fullName}\n` +
        `• Izoh: ${record.notes || params.notes || '—'}\n` +
        `• Sana: ${tashkentTime}`,
    });
  };

  composer.callbackQuery(/^zk_fast:([^:]+):(CASH|CLICK|NONE):(\d+(?:\.\d{1,2})?):(\d+(?:\.\d{1,2})?)(?::(SELF))?$/, async (ctx) => {
    const state = getWizard(ctx.from.id);
    if (!state || !state.photoFileId) {
      await ctx.answerCallbackQuery({ text: 'Jarayon eskirgan. Rasmni qayta yuboring.', show_alert: true });
      return;
    }
    const [, parcelCode, method, amountReceived, delivExp, tag] = ctx.match;
    const user = ctx.authUser!;
    try {
      const dup = await service.checkDuplicate(user, parcelCode!);
      if (dup.isDuplicate) {
        await ctx.answerCallbackQuery({ text: 'Bu zakas ID avval kiritilgan!', show_alert: true });
        await ctx.reply('⚠️ Bu zakas ID avval ro‘yxatga olingan.');
        return;
      }
      const snapshot = {
        photoFileId: state.photoFileId,
        draftId: state.draftId,
        recipientName: state.ocrRecipientName,
        recipientPhone: state.ocrRecipientPhone,
      };
      zakasWizardMap.delete(ctx.from.id);
      await ctx.answerCallbackQuery({ text: 'Saqlandi!' });
      const autoNote =
        tag === 'SELF' && method === 'NONE'
          ? '✅ To‘langan | 🏃 O‘zi olib ketdi (xarajatsiz)'
          : tag === 'SELF'
            ? '🏃 O‘zi olib ketdi (yetkazib berish o‘chirildi -25 000)'
            : Number(delivExp) > 0 && method === 'NONE'
              ? '✅ To‘langan | 🚚 Yetkazib berish (-25 000)'
              : Number(delivExp) > 0
                ? '🚚 Yetkazib berish (-25 000)'
                : method === 'NONE'
                  ? '✅ To‘langan (0 so‘m)'
                  : undefined;

      await finalizeZakasRecord(ctx, {
        parcelCode: parcelCode!,
        photoFileId: snapshot.photoFileId,
        draftId: snapshot.draftId,
        amountReceived: amountReceived!,
        paymentMethod: method as ParcelRecordPaymentMethod,
        autoDelivExp: Number(delivExp) > 0 ? delivExp : undefined,
        recipientName: snapshot.recipientName,
        recipientPhone: snapshot.recipientPhone,
        notes: autoNote,
      });
    } catch (err) {
      zakasWizardMap.delete(ctx.from.id);
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
      await ctx.reply(formatError(err));
    }
  });

  composer.callbackQuery(/^clk_taxi:(.+)$/, async (ctx) => {
    const parcelCode = ctx.match[1]!;
    const { setPendingStep } = await import('../scenes/conversation-state');
    setPendingStep(ctx.from.id, { action: 'CLICK_TAXI_CASH_OUT', parcelCode });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `🚕 *Zakas #${parcelCode} — Shopirga naqd berilgan taksi puli*\n\n` +
        `Qancha naqd berdingiz? (masalan: \`25000\` yoki \`25\`)\n` +
        `_(Bekor qilish: /cancel)_`,
      { parse_mode: 'Markdown' }
    );
  });

  composer.callbackQuery(/^zk_cancel:(.+)$/, async (ctx) => {
    const parcelCode = ctx.match[1]!;
    try {
      const cancelled = await service.cancelParcelRecord(ctx.authUser!, parcelCode);
      await ctx.answerCallbackQuery({ text: 'Bekor qilindi!' });
      await ctx.reply(
        `↩️ *Zakas #${cancelled.parcelCode} bekor qilindi!*\n` +
          `• To‘lov kassadan/Clickdan qaytarildi (tarixda saqlandi).`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
      await ctx.reply(formatError(err));
    }
  });

  const sendZakasSearchResult = async (ctx: BotContext, code: string) => {
    const user = ctx.authUser!;
    const rec = await service.findByCode(user, code);
    if (!rec) {
      await ctx.reply(`❌ \`${code.toUpperCase()}\` Zakas ID topilmadi.`, { parse_mode: 'Markdown' });
      return;
    }
    const kb = new InlineKeyboard();
    if (rec.status !== 'CANCELLED' && (user.role === 'ADMIN' || rec.employeeId === user.id)) {
      kb.text('↩️ Bekor qilish (Xato)', `zk_cancel:${rec.parcelCode}`).row();
    }
    if (user.role === 'ADMIN') {
      kb.text('✏️ To‘lovni tuzatish (Admin)', `zk_corr_start:${rec.parcelCode}`);
    }
    await ctx.replyWithPhoto(rec.photoFileId, {
      caption:
        `📦 Zakas ID: ${rec.parcelCode}\n` +
        (rec.recipientPhone || rec.recipientName
          ? `📞 Qabul qiluvchi: ${rec.recipientName ?? ''} ${rec.recipientPhone ?? ''}\n`
          : '') +
        `👤 Xodim: ${rec.employeeName ?? 'Xodim'}\n` +
        `💰 Summa: ${formatUzs(rec.amountReceived)} (${rec.paymentMethod})\n` +
        `📌 Holat: ${rec.status}\n` +
        `🕒 Sana: ${rec.createdAt.toLocaleString()}` +
        (rec.notes ? `\n📝 Izoh: ${rec.notes}` : ''),
      reply_markup: kb.inline_keyboard.length > 0 ? kb : undefined,
    });
  };

  composer.command('find', async (ctx) => {
    const arg = (ctx.match ?? '').trim();
    if (!arg) {
      await ctx.reply('🔎 Qidirish uchun ID yozing. Masalan: `/find 1232402`', {
        parse_mode: 'Markdown',
      });
      return;
    }
    try {
      await sendZakasSearchResult(ctx, arg);
    } catch (err) {
      await ctx.reply(formatError(err));
    }
  });

  // 5-qadam: Izohsiz saqlash
  composer.callbackQuery('zk_skip_notes', async (ctx) => {
    const state = getWizard(ctx.from.id);
    if (!state || state.step !== 'WAIT_NOTES') {
      await ctx.answerCallbackQuery();
      return;
    }

    const snapshot = {
      parcelCode: state.parcelCode!,
      photoFileId: state.photoFileId!,
      draftId: state.draftId,
      amountReceived: state.amountReceived!,
      paymentMethod: state.paymentMethod!,
      autoDelivExp: state.autoDeliveryExpenseAmount,
      recipientName: state.ocrRecipientName,
      recipientPhone: state.ocrRecipientPhone,
      notes: state.autoSelfPickup
        ? '🏃 O‘zi olib ketdi (yetkazib berish o‘chirildi -25 000)'
        : state.autoDeliveryExpenseAmount
          ? '🚚 Yetkazib berish (-25 000)'
          : undefined,
    };
    zakasWizardMap.delete(ctx.from.id);
    try {
      await ctx.answerCallbackQuery({ text: 'Saqlandi!' });
      await finalizeZakasRecord(ctx, snapshot);
    } catch (err) {
      await ctx.reply(formatError(err));
    }
  });

  // Admin: Bugungi zakaslar hisoboti + rasmlar
  composer.callbackQuery('rep:ZAKAS_TODAY', requireRole('ADMIN'), async (ctx) => {
    await ctx.answerCallbackQuery();
    const report = await service.getAdminReport(ctx.authUser!);

    const lines: string[] = [
      `📦 *Bugungi zakaslar hisoboti*\n`,
      `• Jami zakaslar: ${report.totalCount} ta`,
      `• Naqd tushum: ${formatUzs(report.cashTotal)}`,
      `• Click tushumi: ${formatUzs(report.clickTotal)}`,
      `• To‘lovsiz zakaslar: ${report.unpaidCount} ta`,
      `• Takroriy ID ogohlantirishlari: ${report.duplicateAttempts.length} ta\n`,
    ];

    if (report.byEmployee.length > 0) {
      lines.push('*Xodimlar kesimida:*');
      for (const e of report.byEmployee) {
        lines.push(
          `• ${e.employeeName}: ${e.count} ta (Naqd ${formatUzs(e.cashTotal)}, Click ${formatUzs(e.clickTotal)}, To‘lovsiz ${e.unpaidCount})`
        );
      }
    }

    const selfPickups = report.records.filter(
      (r) => r.status !== 'CANCELLED' && r.notes?.includes('O‘zi olib ketdi')
    );
    if (selfPickups.length > 0) {
      lines.push(`\n🏃 *O‘zi olib ketganlar (${selfPickups.length} ta):*`);
      for (const s of selfPickups.slice(0, 15)) {
        lines.push(`• \`${s.parcelCode}\` — ${formatUzs(s.amountReceived)} (${s.paymentMethod})`);
      }
    }

    if (report.duplicateAttempts.length > 0) {
      lines.push('\n⚠️ *Takroriy ID urinishlari:*');
      for (const d of report.duplicateAttempts.slice(0, 5)) {
        lines.push(`• \`${d.parcelCode}\` — ${d.attemptedByName}`);
      }
    }

    const kb = new InlineKeyboard();
    if (report.records.length > 0) {
      kb.text('🖼 Zakas rasmlarini ko‘rish (oxirgi 5 ta)', 'rep:ZAKAS_PHOTOS');
    }

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'Markdown',
      reply_markup: report.records.length > 0 ? kb : undefined,
    });
  });

  composer.callbackQuery('rep:ZAKAS_PHOTOS', requireRole('ADMIN'), async (ctx) => {
    await ctx.answerCallbackQuery();
    const report = await service.getAdminReport(ctx.authUser!);
    const recent = report.records.slice(0, 5);

    for (const r of recent) {
      await ctx.replyWithPhoto(r.photoFileId, {
        caption:
          `📦 Zakas ID: ${r.parcelCode}\n` +
          `👤 Xodim: ${r.employeeName ?? 'Xodim'}\n` +
          `💰 Summa: ${formatUzs(r.amountReceived)} (${r.paymentMethod})` +
          (r.notes ? `\n📝 Izoh: ${r.notes}` : ''),
      });
    }
  });

  // Matnli qadamlar (2, 3, 5-qadamlar) + bo'sh holatda ID bo'yicha tezkor qidirish
  composer.on('message:text', async (ctx, next) => {
    const state = getWizard(ctx.from.id);
    const text = ctx.message.text.trim();
    if (!state) {
      if (
        !getPendingStep(ctx.from.id) &&
        (/^\d{5,12}$/.test(text) || /^ZK-[A-Z0-9-]+$/i.test(text))
      ) {
        try {
          await sendZakasSearchResult(ctx, text);
          return;
        } catch {
          // Fall through if error
        }
      }
      await next();
      return;
    }

    const user = ctx.authUser!;

    if (state.step === 'WAIT_SEARCH_CODE') {
      try {
        zakasWizardMap.delete(ctx.from.id);
        await sendZakasSearchResult(ctx, text);
      } catch (err) {
        await ctx.reply(formatError(err));
      }
      return;
    }

    if (state.step === 'WAIT_CORRECTION') {
      const parts = text.split(/\s+/);
      const rawAmt = expandShortSum(parts[0] ?? '');
      const methodRaw = (parts[1] ?? '').toLowerCase();
      const reason = parts.slice(2).join(' ').trim();

      if (!/^\d+(\.\d{1,2})?$/.test(rawAmt) || !reason) {
        await ctx.reply(
          '❌ Format: `Summa Usul Sabab`\nMasalan: `150 click Adashib naqd yozilgan`',
          { parse_mode: 'Markdown' }
        );
        return;
      }

      let method: ParcelRecordPaymentMethod = 'NONE';
      if (Number(rawAmt) > 0) {
        method = methodRaw.includes('click') || methodRaw.includes('klik') ? 'CLICK' : 'CASH';
      }

      try {
        const updated = await service.correctParcelRecordPayment(user, {
          parcelCode: state.parcelCode!,
          newAmount: rawAmt,
          newMethod: method,
          reason,
        });
        zakasWizardMap.delete(ctx.from.id);
        let cashLine = '';
        if (cashDeps) {
          const expectedStr = await notifyCashBalanceUpdate({
            api: ctx.api,
            actor: user,
            userService: cashDeps.userService,
            cashService: cashDeps.cashService,
            actionLabel: `✏️ Zakas #${updated.parcelCode} tuzatildi → ${formatUzs(updated.amountReceived)} (${updated.paymentMethod})`,
          });
          if (expectedStr) {
            cashLine = `\n💵 Kassada bo‘lishi kerak: *${expectedStr}*`;
          }
        }
        await ctx.reply(
          `✅ *Zakas #${updated.parcelCode} tuzatildi!*\n` +
            `• Yangi summa: ${formatUzs(updated.amountReceived)} (${updated.paymentMethod})\n` +
            `• Sabab: ${reason}` +
            cashLine,
          { parse_mode: 'Markdown' }
        );
      } catch (err) {
        await ctx.reply(formatError(err));
      }
      return;
    }

    if (state.step === 'WAIT_PHOTO') {
      await ctx.reply('Iltimos, avval zakas **rasmini** yuboring (matn emas).', {
        parse_mode: 'Markdown',
      });
      return;
    }

    if (state.step === 'WAIT_CODE') {
      try {
        const dup = await service.checkDuplicate(user, text);
        if (dup.isDuplicate) {
          await ctx.reply(
            '⚠️ Bu zakas ID avval ro‘yxatga olingan.\nIltimos, boshqa Zakas ID kiriting yoki /cancel bosing.'
          );
          return;
        }
        state.parcelCode = service.normalizeCode(text);
        state.step = 'WAIT_AMOUNT';
        const kb = new InlineKeyboard();
        if (state.ocrAmount) {
          kb.text(`🤖 ${formatUzs(state.ocrAmount)}`, `zk_amt:${state.ocrAmount}`).row();
        }
        kb.text('⏭ To‘lovsiz (0)', 'zk_amt:0')
          .text('15 000', 'zk_amt:15000')
          .text('25 000', 'zk_amt:25000')
          .row()
          .text('50 000', 'zk_amt:50000')
          .text('100 000', 'zk_amt:100000');

        await ctx.reply(
          '*3/5.* Qabul qilingan summani tanlang yoki yozing:',
          { parse_mode: 'Markdown', reply_markup: kb }
        );
      } catch (err) {
        await ctx.reply(formatError(err));
      }
      return;
    }

    if (state.step === 'WAIT_AMOUNT') {
      const lower = text.toLowerCase();
      const isSkipZero =
        lower === '-' ||
        lower === 'yoq' ||
        lower === "yo'q" ||
        lower === 'yo‘q' ||
        lower === 'tolovsiz' ||
        lower === "to'lovsiz" ||
        lower === 'to‘lovsiz';
      const cleaned = isSkipZero ? '0' : expandShortSum(text);
      if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
        await ctx.reply('❌ Summa raqamda bo‘lishi kerak (yoki **To‘lovsiz (0)** tugmasini bosing):', {
          parse_mode: 'Markdown',
        });
        return;
      }

      state.amountReceived = cleaned;

      if (Number(cleaned) === 0) {
        state.paymentMethod = 'NONE';
        state.step = 'WAIT_NOTES';
        const kb = new InlineKeyboard().text('⏭ O‘tkazib yuborish', 'zk_skip_notes');
        await ctx.reply(
          'Summa `0` (to‘lov yo‘q).\n\n*5/5.* Izoh kiriting (ixtiyoriy):',
          { parse_mode: 'Markdown', reply_markup: kb }
        );
        return;
      }

      state.step = 'WAIT_METHOD';
      const kb = new InlineKeyboard()
        .text('💵 Naqd', 'zk_pay:CASH')
        .text('💳 Click', 'zk_pay:CLICK');

      await ctx.reply('*4/5.* To‘lov turini tanlang:', {
        parse_mode: 'Markdown',
        reply_markup: kb,
      });
      return;
    }

    if (state.step === 'WAIT_NOTES') {
      const snapshot = {
        parcelCode: state.parcelCode!,
        photoFileId: state.photoFileId!,
        draftId: state.draftId,
        amountReceived: state.amountReceived!,
        paymentMethod: state.paymentMethod!,
        autoDelivExp: state.autoDeliveryExpenseAmount,
        recipientName: state.ocrRecipientName,
        recipientPhone: state.ocrRecipientPhone,
        notes: state.autoSelfPickup
          ? `🏃 O‘zi olib ketdi (yetkazib berish o‘chirildi -25 000) — ${text}`
          : state.autoDeliveryExpenseAmount
            ? `🚚 Yetkazib berish (-25 000) — ${text}`
            : text,
      };
      zakasWizardMap.delete(ctx.from.id);
      try {
        await finalizeZakasRecord(ctx, snapshot);
      } catch (err) {
        await ctx.reply(formatError(err));
      }
      return;
    }

    await next();
  });

  return composer;
}
