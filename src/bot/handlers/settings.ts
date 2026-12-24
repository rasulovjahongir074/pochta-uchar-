import { Composer, InlineKeyboard } from 'grammy';
import { BotContext } from '../../types/bot';
import { MENU_LABELS } from '../keyboards/main-menu';
import { requireRole } from '../middlewares/rbac';
import { UserService } from '../../modules/users/user.service';
import { CashService } from '../../modules/cash/cash.service';
import {
  clearPendingStep,
  getPendingStep,
  setPendingStep,
} from '../scenes/conversation-state';

export interface SettingsHandlerDeps {
  userService: UserService;
  cashService: CashService;
}

function formatError(err: unknown): string {
  const msg = err instanceof Error ? err.message : 'Noma’lum xatolik yuz berdi.';
  return `❌ ${msg.replace(/^[A-Z_]+:\s*/, '')}`;
}

export function createSettingsHandlers(deps: SettingsHandlerDeps): Composer<BotContext> {
  const composer = new Composer<BotContext>();

  composer.hears(MENU_LABELS.SETTINGS, requireRole('ADMIN'), async (ctx) => {
    const kb = new InlineKeyboard()
      .text('➕ Yangi xodim qo‘shish', 'set:add_emp')
      .row()
      .text('👥 Xodimlar ro‘yxati', 'set:list_emp');

    await ctx.reply(
      `⚙️ *Administrator sozlamalari*\n\n` +
        `Filial: *${ctx.authUser!.branchName}*\n` +
        `Bu bo‘lim orqali yangi xodimlarni qo‘shishingiz va ularning ruxsatlarini boshqarishingiz mumkin:`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery('set:add_emp', requireRole('ADMIN'), async (ctx) => {
    setPendingStep(ctx.from.id, { action: 'ADMIN_ADD_EMPLOYEE' });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `➕ *Yangi xodim qo‘shish*\n\n` +
        `Quyidagi usullardan birini ishlating:\n` +
        `1️⃣ Xodimning *Telegram ID va ismini* yozing:\n` +
        `   Masalan: \`8000183783 Sardor Alimov\`\n` +
        `2️⃣ Yoki xodimning biror xabarini shu yerga **forward (uzatish)** qiling!\n\n` +
        `_(Xodim botga /start bossa ham o‘z ID sini ko‘radi. Bekor qilish: /cancel)_`,
      { parse_mode: 'Markdown' }
    );
  });

  composer.callbackQuery('set:list_emp', requireRole('ADMIN'), async (ctx) => {
    await ctx.answerCallbackQuery();
    const users = await deps.userService.listBranchUsers(ctx.authUser!);

    if (users.length === 0) {
      await ctx.reply('Hozircha foydalanuvchilar yo‘q.');
      return;
    }

    const lines: string[] = ['👥 *Filial xodimlari ro‘yxati:*\n'];
    const kb = new InlineKeyboard();

    for (const u of users) {
      const roleLabel = u.role === 'ADMIN' ? '👑 Admin' : '👤 Xodim';
      const statusLabel = u.isActive ? '✅ Faol' : '⛔ O‘chirilgan';
      lines.push(
        `• *${u.fullName}* — ${roleLabel} | ${statusLabel}\n  ID: \`${u.telegramId.toString()}\``
      );

      if (u.id !== ctx.authUser!.id) {
        kb.text(
          `${u.isActive ? '⛔ O‘chirish' : '✅ Yoqish'}: ${u.fullName}`,
          `set:toggle:${u.id}:${u.isActive ? '0' : '1'}`
        ).row();
      }
    }

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'Markdown',
      reply_markup: kb,
    });
  });

  composer.callbackQuery(/^set:toggle:([^:]+):(0|1)$/, requireRole('ADMIN'), async (ctx) => {
    const targetId = ctx.match[1]!;
    const active = ctx.match[2] === '1';

    try {
      const updated = await deps.userService.setActiveStatus(
        ctx.authUser!,
        targetId,
        active
      );
      await ctx.answerCallbackQuery({
        text: `${updated.fullName}: ${active ? 'Faollashtirildi' : 'O‘chirildi'}`,
      });
      await ctx.reply(
        `✅ *${updated.fullName}* holati yangilandi: ${active ? 'Faol' : 'O‘chirilgan'}.`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
      await ctx.reply(formatError(err));
    }
  });

  composer.on('message', async (ctx, next) => {
    const step = getPendingStep(ctx.from.id);
    if (!step || step.action !== 'ADMIN_ADD_EMPLOYEE') {
      await next();
      return;
    }

    let idStr = '';
    let fullName = '';

    // 1. Check if message was forwarded from a user
    const fwd = ctx.message.forward_origin;
    if (fwd && fwd.type === 'user') {
      idStr = String(fwd.sender_user.id);
      fullName = [fwd.sender_user.first_name, fwd.sender_user.last_name]
        .filter(Boolean)
        .join(' ')
        .trim();
    } else if (ctx.message.text) {
      // 2. Parse text: accept both "123456789 Sardor" and "Sardor 123456789"
      const tokens = ctx.message.text.trim().split(/\s+/);
      const idToken = tokens.find((t) => /^\d{5,15}$/.test(t));
      if (idToken) {
        idStr = idToken;
        fullName = tokens.filter((t) => t !== idToken).join(' ').trim();
      }
    }

    if (!/^\d{5,15}$/.test(idStr) || fullName.length < 2) {
      await ctx.reply(
        '❌ Noto‘g‘ri format. Telegram ID (raqam) va ism kiriting.\n' +
          'Masalan: `8000183783 Sardor Alimov` (yoki xodim xabarini forward qiling).',
        { parse_mode: 'Markdown' }
      );
      return;
    }

    try {
      const created = await deps.userService.registerEmployee(ctx.authUser!, {
        telegramId: idStr,
        fullName,
        role: 'EMPLOYEE',
      });
      await deps.cashService.getOrCreateEmployeeCashAccount(created);
      clearPendingStep(ctx.from.id);

      await ctx.reply(
        `✅ *Yangi xodim qo‘shildi!*\n\n` +
          `• Ism: *${created.fullName}*\n` +
          `• Telegram ID: \`${created.telegramId.toString()}\`\n` +
          `• Rol: Xodim\n` +
          `• Shaxsiy naqd kassa avtomatik ochildi.\n\n` +
          `Endi u botga /start yuborib ishlashi mumkin.`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      clearPendingStep(ctx.from.id);
      await ctx.reply(formatError(err));
    }
  });

  return composer;
}
