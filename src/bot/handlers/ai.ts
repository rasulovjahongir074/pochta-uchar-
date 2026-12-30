import { Composer, InlineKeyboard } from 'grammy';
import { BotContext } from '../../types/bot';
import { MENU_LABELS } from '../keyboards/main-menu';
import { requireRole } from '../middlewares/rbac';
import { FinanceAiService } from '../../ai/finance/finance-ai.service';
import { DirectorAiService } from '../../ai/director/director-ai.service';
import { ParcelAiService } from '../../ai/parcel/parcel-ai.service';
import { AlertAiService } from '../../ai/alerts/alert-ai.service';
import {
  clearPendingStep,
  getPendingStep,
  setPendingStep,
} from '../scenes/conversation-state';

export interface AiHandlerDeps {
  financeAi: FinanceAiService;
  directorAi: DirectorAiService;
  parcelAi: ParcelAiService;
  alertAi: AlertAiService;
}

function formatAiError(err: unknown): string {
  const msg = err instanceof Error ? err.message : 'AI xizmatida xatolik yuz berdi.';
  return `❌ ${msg.replace(/^[A-Z_]+:\s*/, '')}`;
}

export function createAiHandlers(deps: AiHandlerDeps): Composer<BotContext> {
  const composer = new Composer<BotContext>();

  composer.hears(MENU_LABELS.AI_ASSISTANT, requireRole('ADMIN'), async (ctx) => {
    const kb = new InlineKeyboard()
      .text('📊 Finance AI tahlili', 'ai:finance')
      .text('💬 Director AI (Savol)', 'ai:director')
      .row()
      .text('📦 Parcel AI', 'ai:parcel')
      .text('🚨 Alert AI', 'ai:alerts')
      .row()
      .text('🔍 Kamomad sababini tekshirish', 'ai:discrepancy');

    await ctx.reply(
      '🤖 *UCHAR EXPRESS AI Yordamchi*\n\n' +
        '_Eslatma: AI faqat bazadagi real ma’lumotlarni tahlil qiladi va hech qachon moliyaviy yozuvlarni o‘zgartirmaydi._\n\n' +
        'Bo‘limni tanlang:',
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery('ai:discrepancy', async (ctx) => {
    await ctx.answerCallbackQuery({ text: 'AI tekshirmoqda...' });
    try {
      const text = await deps.financeAi.investigateDiscrepancy(ctx.authUser!);
      await ctx.reply(text, { parse_mode: 'Markdown' }).catch(async () => {
        await ctx.reply(text.replace(/[*_`]/g, ''));
      });
    } catch (err) {
      await ctx.reply(formatAiError(err));
    }
  });

  composer.callbackQuery('ai:finance', requireRole('ADMIN'), async (ctx) => {
    await ctx.answerCallbackQuery();
    try {
      const res = await deps.financeAi.analyzeBranchFinance(ctx.authUser!, 'DAILY');
      await ctx.reply(res.summaryText);
    } catch (err) {
      await ctx.reply(formatAiError(err));
    }
  });

  composer.callbackQuery('ai:director', requireRole('ADMIN'), async (ctx) => {
    setPendingStep(ctx.from.id, { action: 'AI_DIRECTOR_QUESTION' });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      'Savolingizni yozing (masalan: _Bugun qancha pul tushdi?_ yoki _Qaysi kassada farq bor?_):\nBekor qilish: /cancel',
      { parse_mode: 'Markdown' }
    );
  });

  composer.callbackQuery('ai:parcel', requireRole('ADMIN'), async (ctx) => {
    await ctx.answerCallbackQuery();
    try {
      const res = await deps.parcelAi.analyzeParcels(ctx.authUser!);
      await ctx.reply(res.notificationListText);
    } catch (err) {
      await ctx.reply(formatAiError(err));
    }
  });

  composer.callbackQuery('ai:alerts', requireRole('ADMIN'), async (ctx) => {
    await ctx.answerCallbackQuery();
    try {
      const alerts = await deps.alertAi.checkAlerts(ctx.authUser!);
      if (alerts.length === 0) {
        await ctx.reply('✅ Hozircha muhim ogohlantirishlar yo‘q.');
        return;
      }
      const text = alerts.map((a) => `• [${a.severity}] ${a.message}`).join('\n');
      await ctx.reply(`🚨 Alert AI ogohlantirishlari:\n\n${text}`);
    } catch (err) {
      await ctx.reply(formatAiError(err));
    }
  });

  composer.command('ai', requireRole('ADMIN'), async (ctx) => {
    const q = (ctx.match ?? '').trim();
    if (!q) {
      if (ctx.from) {
        setPendingStep(ctx.from.id, { action: 'AI_DIRECTOR_QUESTION' });
      }
      await ctx.reply(
        'Savolingizni yozing (masalan: _#1235961 nega unday chiqdi?_ yoki _Kassada nega 367 ming?_):',
        { parse_mode: 'Markdown' }
      );
      return;
    }
    try {
      const res = await deps.directorAi.ask(ctx.authUser!, q);
      await ctx.reply(res.answer);
    } catch (err) {
      await ctx.reply(formatAiError(err));
    }
  });

  composer.on('message:text', async (ctx, next) => {
    const step = getPendingStep(ctx.from.id);
    if (!step || step.action !== 'AI_DIRECTOR_QUESTION') {
      await next();
      return;
    }

    clearPendingStep(ctx.from.id);
    try {
      const res = await deps.directorAi.ask(ctx.authUser!, ctx.message.text);
      await ctx.reply(res.answer);
    } catch (err) {
      await ctx.reply(formatAiError(err));
    }
  });

  return composer;
}
