import { Composer, InlineKeyboard } from 'grammy';
import { ParcelRecordPaymentMethod } from '@prisma/client';
import { BotContext } from '../../types/bot';
import { MENU_LABELS } from '../keyboards/main-menu';
import { requireRole } from '../middlewares/rbac';
import { ParcelRecordService } from '../../modules/parcel-records/parcel-record.service';
import { ParcelOcrService } from '../../ai/receipt/parcel-ocr.service';
import { formatUzs } from '../../accounting/calculations/money';

export interface ParcelRecordOcrDeps {
  parcelOcr: ParcelOcrService;
  botToken: string;
  isConfigured: () => boolean;
}

interface ZakasWizardState {
  step: 'WAIT_PHOTO' | 'WAIT_CODE' | 'WAIT_AMOUNT' | 'WAIT_METHOD' | 'WAIT_NOTES';
  photoFileId?: string;
  parcelCode?: string;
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
  ocrDeps?: ParcelRecordOcrDeps
): Composer<BotContext> {
  const composer = new Composer<BotContext>();

  // 📦 Yangi zakas qo‘shish
  composer.hears(MENU_LABELS.NEW_PARCEL_RECORD, async (ctx) => {
    zakasWizardMap.set(ctx.from!.id, {
      step: 'WAIT_PHOTO',
      createdAt: Date.now(),
    });
    await ctx.reply(
      '📦 *Yangi zakas qo‘shish (1/5)*\n\nIltimos, zakas rasmini yuboring.\n_(Bekor qilish: /cancel)_',
      { parse_mode: 'Markdown' }
    );
  });

  composer.command('cancel', async (ctx, next) => {
    if (ctx.from && zakasWizardMap.has(ctx.from.id)) {
      zakasWizardMap.delete(ctx.from.id);
      await ctx.reply('Zakas kiritish bekor qilindi.');
      return;
    }
    await next();
  });

  // 1-qadam: Rasm qabul qilish
  composer.on('message:photo', async (ctx, next) => {
    const state = getWizard(ctx.from.id);
    if (!state || state.step !== 'WAIT_PHOTO') {
      await next();
      return;
    }

    const photos = ctx.message.photo;
    const bestPhoto = photos[photos.length - 1];
    if (!bestPhoto) {
      await ctx.reply('Rasmni o‘qib bo‘lmadi. Iltimos, qayta yuboring.');
      return;
    }

    state.photoFileId = bestPhoto.file_id;
    state.step = 'WAIT_CODE';

    // Optional AI OCR (never auto-saves; asks employee for confirmation)
    if (ocrDeps && ocrDeps.isConfigured()) {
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
          const ocr = await ocrDeps.parcelOcr.extractFromPhotoUrl(url);
          const detectedId = ocr.parcelCode ?? ocr.trackingNumber;
          if (detectedId) {
            const cleanCode = service.normalizeCode(detectedId);
            const kb = new InlineKeyboard().text(`✅ Ha, shu ID: ${cleanCode}`, `zk_ocr_id:${cleanCode}`);
            await ctx.reply(
              `✅ Rasm qabul qilindi.\n\n🤖 *AI rasmdan topdi:*\n` +
                `• Zakas ID: \`${cleanCode}\`\n` +
                (ocr.visibleAmount ? `• Ko‘ringan summa: ${ocr.visibleAmount} so‘m\n` : '') +
                `\nTasdiqlaysizmi yoki boshqa Zakas ID kiriting:`,
              { parse_mode: 'Markdown', reply_markup: kb }
            );
            return;
          }
        }
      } catch {
        // Fallback to manual entry if OCR fails
      }
    }

    await ctx.reply(
      '✅ Rasm qabul qilindi.\n\n*2/5.* Zakas ID raqamini kiriting (masalan: `ZK-1024`):',
      { parse_mode: 'Markdown' }
    );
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
      await ctx.reply(
        `✅ Zakas ID: \`${state.parcelCode}\`\n\n*3/5.* Zakas uchun qabul qilingan pul summasini kiriting (agar pul qabul qilinmagan bo‘lsa, \`0\` yozing):`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      await ctx.reply(formatError(err));
    }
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

  // 5-qadam: Izohsiz saqlash
  composer.callbackQuery('zk_skip_notes', async (ctx) => {
    const state = getWizard(ctx.from.id);
    if (!state || state.step !== 'WAIT_NOTES') {
      await ctx.answerCallbackQuery();
      return;
    }

    const user = ctx.authUser!;
    try {
      const record = await service.createParcelRecord(user, {
        parcelCode: state.parcelCode!,
        photoFileId: state.photoFileId!,
        amountReceived: state.amountReceived!,
        paymentMethod: state.paymentMethod!,
      });
      zakasWizardMap.delete(ctx.from.id);
      await ctx.answerCallbackQuery({ text: 'Saqlandi!' });
      await ctx.reply(
        `✅ *Zakas muvaffaqiyatli ro‘yxatga olindi!*\n\n` +
          `• Zakas ID: \`${record.parcelCode}\`\n` +
          `• Summa: ${formatUzs(record.amountReceived)}\n` +
          `• To‘lov turi: ${record.paymentMethod}\n` +
          `• Xodim: ${user.fullName}`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      zakasWizardMap.delete(ctx.from.id);
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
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

  // Matnli qadamlar (2, 3, 5-qadamlar)
  composer.on('message:text', async (ctx, next) => {
    const state = getWizard(ctx.from.id);
    if (!state) {
      await next();
      return;
    }

    const user = ctx.authUser!;
    const text = ctx.message.text.trim();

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
        await ctx.reply(
          '*3/5.* Zakas uchun qabul qilingan pul summasini kiriting (agar pul qabul qilinmagan bo‘lsa, `0` yozing):',
          { parse_mode: 'Markdown' }
        );
      } catch (err) {
        await ctx.reply(formatError(err));
      }
      return;
    }

    if (state.step === 'WAIT_AMOUNT') {
      const cleaned = text.replace(/[,_\s]/g, '');
      if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
        await ctx.reply('❌ Summa faqat musbat raqam yoki 0 bo‘lishi kerak (masalan: `150000` yoki `0`).', {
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
      try {
        const record = await service.createParcelRecord(user, {
          parcelCode: state.parcelCode!,
          photoFileId: state.photoFileId!,
          amountReceived: state.amountReceived!,
          paymentMethod: state.paymentMethod!,
          notes: text,
        });
        zakasWizardMap.delete(ctx.from.id);
        await ctx.reply(
          `✅ *Zakas muvaffaqiyatli ro‘yxatga olindi!*\n\n` +
            `• Zakas ID: \`${record.parcelCode}\`\n` +
            `• Summa: ${formatUzs(record.amountReceived)}\n` +
            `• To‘lov turi: ${record.paymentMethod}\n` +
            `• Izoh: ${record.notes ?? '—'}\n` +
            `• Xodim: ${user.fullName}`,
          { parse_mode: 'Markdown' }
        );
      } catch (err) {
        zakasWizardMap.delete(ctx.from.id);
        await ctx.reply(formatError(err));
      }
      return;
    }

    await next();
  });

  return composer;
}
