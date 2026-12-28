import { Composer, InlineKeyboard } from 'grammy';
import { BotContext } from '../../types/bot';
import { MENU_LABELS } from '../keyboards/main-menu';
import { requireRole } from '../middlewares/rbac';
import { invalidateAuthCache } from '../middlewares/auth';
import { UserService } from '../../modules/users/user.service';
import { CashService } from '../../modules/cash/cash.service';
import {
  getBranchArchiveGroup,
  setBranchArchiveGroup,
} from '../../modules/notifications/group-archive.helper';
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

  composer.on('my_chat_member', async (ctx) => {
    const chat = ctx.myChatMember.chat;
    if (chat.type !== 'group' && chat.type !== 'supergroup') return;
    const status = ctx.myChatMember.new_chat_member.status;
    if (status !== 'member' && status !== 'administrator') return;
    if (ctx.authUser?.role !== 'ADMIN') return;

    try {
      await setBranchArchiveGroup(ctx.authUser.branchId, chat.id.toString());
      await ctx.api.sendMessage(
        chat.id,
        '✅ *Ushbu guruh UCHAR EXPRESS arxiv guruhi sifatida avtomatik ulandi!*\n' +
          'Endi har bir zakas, Click cheki va xarajat cheki rasmi izohlari bilan shu yerga yuboriladi.',
        { parse_mode: 'Markdown' }
      );
    } catch {
      // Ignore if bot lacks permission to send message yet
    }
  });

  composer.command(['guruh', 'setgroup'], requireRole('ADMIN'), async (ctx) => {
    const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
    if (!isGroup) {
      await ctx.reply(
        '📢 *Arxiv guruhni ulash:*\n\n' +
          '1️⃣ Botni kerakli Telegram guruhingizga qo‘shing.\n' +
          '2️⃣ O‘sha guruh ichida `/guruh` buyrug‘ini yuboring.\n\n' +
          'Shundan so‘ng har bir zakas va Click chek rasmi izohi bilan avtomatik o‘sha guruhga tashlanadi.',
        { parse_mode: 'Markdown' }
      );
      return;
    }

    try {
      await setBranchArchiveGroup(ctx.authUser!.branchId, ctx.chat.id.toString());
      await ctx.reply(
        '✅ *Ushbu guruh UCHAR EXPRESS arxiv guruhi sifatida ulandi!*\n' +
          'Endi har bir zakas, Click cheki va xarajat cheki rasmi izohlari bilan shu guruhga yuboriladi.',
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      await ctx.reply(formatError(err));
    }
  });

  composer.hears(MENU_LABELS.SETTINGS, requireRole('ADMIN'), async (ctx) => {
    const archiveGroupId = await getBranchArchiveGroup(ctx.authUser!.branchId);
    const kb = new InlineKeyboard()
      .text('➕ Yangi xodim qo‘shish', 'set:add_emp')
      .row()
      .text('👑 Yangi Admin (Boshliq) qo‘shish', 'set:add_admin')
      .row()
      .text('👥 Xodimlar va Adminlar ro‘yxati', 'set:list_emp');
    if (archiveGroupId) {
      kb.row().text('❌ Arxiv guruhni uzish', 'set:unlink_group');
    }

    await ctx.reply(
      `⚙️ *Administrator sozlamalari*\n\n` +
        `Filial: *${ctx.authUser!.branchName}*\n` +
        `📢 Arxiv guruh: ${archiveGroupId ? `✅ Ulangan (\`${archiveGroupId}\`)` : '⚪ Ulanmagan (botni guruhga qo‘shib `/guruh` yozing)'}\n\n` +
        `Bu bo‘lim orqali yangi xodimlarni yoki boshliqni (Admin) qo‘shishingiz va ruxsatlarni boshqarishingiz mumkin:`,
      { parse_mode: 'Markdown', reply_markup: kb }
    );
  });

  composer.callbackQuery('set:unlink_group', requireRole('ADMIN'), async (ctx) => {
    await setBranchArchiveGroup(ctx.authUser!.branchId, null);
    await ctx.answerCallbackQuery({ text: 'Arxiv guruh uzildi!' });
    await ctx.reply('✅ Arxiv guruh uzildi. Qayta ulash uchun guruhda `/guruh` yozing.', {
      parse_mode: 'Markdown',
    });
  });

  composer.callbackQuery(/^set:(add_emp|add_admin)$/, requireRole('ADMIN'), async (ctx) => {
    const isBoss = ctx.match[1] === 'add_admin';
    setPendingStep(ctx.from.id, {
      action: isBoss ? 'ADMIN_ADD_ADMIN' : 'ADMIN_ADD_EMPLOYEE',
    });
    await ctx.answerCallbackQuery();
    await ctx.reply(
      `${isBoss ? '👑 *Yangi Admin (Boshliq) qo‘shish*' : '➕ *Yangi xodim qo‘shish*'}\n\n` +
        `Quyidagi usullardan birini ishlating:\n` +
        `1️⃣ *Telegram ID va ismini* yozing:\n` +
        `   Masalan: \`8000183783 Nurbek Aka\`\n` +
        `2️⃣ Yoki uning biror xabarini shu yerga **forward (uzatish)** qiling!\n\n` +
        `_(Botga /start bossa ham o‘z ID sini ko‘radi. Bekor qilish: /cancel)_`,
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
        const nextRole = u.role === 'ADMIN' ? 'EMPLOYEE' : 'ADMIN';
        const roleBtnLabel = u.role === 'ADMIN' ? '👤 Xodim qilish' : '👑 Admin qilish';
        kb.text(
          `${u.isActive ? '⛔ O‘chirish' : '✅ Yoqish'}: ${u.fullName}`,
          `set:toggle:${u.id}:${u.isActive ? '0' : '1'}`
        )
          .text(roleBtnLabel, `set:role:${u.id}:${nextRole}`)
          .row();
      }
    }

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'Markdown',
      reply_markup: kb,
    });
  });

  composer.callbackQuery(/^set:role:([^:]+):(ADMIN|EMPLOYEE)$/, requireRole('ADMIN'), async (ctx) => {
    const targetId = ctx.match[1]!;
    const role = ctx.match[2] as 'ADMIN' | 'EMPLOYEE';
    try {
      const updated = await deps.userService.changeRole(ctx.authUser!, targetId, role);
      invalidateAuthCache(updated.telegramId);
      await ctx.answerCallbackQuery({ text: `Rol yangilandi: ${role}` });
      await ctx.reply(
        `✅ *${updated.fullName}* roli o‘zgartirildi: ${role === 'ADMIN' ? '👑 Admin (Boshliq)' : '👤 Xodim'}.`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      await ctx.answerCallbackQuery({ text: 'Xatolik', show_alert: true });
      await ctx.reply(formatError(err));
    }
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
      invalidateAuthCache(updated.telegramId);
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
    if (!step || (step.action !== 'ADMIN_ADD_EMPLOYEE' && step.action !== 'ADMIN_ADD_ADMIN')) {
      await next();
      return;
    }

    const targetRole = step.action === 'ADMIN_ADD_ADMIN' ? 'ADMIN' : 'EMPLOYEE';

    let idStr = '';
    let fullName = '';

    // 1. Check if message was forwarded from a user
    const fwd = ctx.message.forward_origin;
    if (fwd) {
      if (fwd.type === 'user') {
        idStr = String(fwd.sender_user.id);
        fullName = [fwd.sender_user.first_name, fwd.sender_user.last_name]
          .filter(Boolean)
          .join(' ')
          .trim();
      } else if (fwd.type === 'hidden_user') {
        await ctx.reply(
          `⚠️ *${fwd.sender_user_name}* Telegram'da maxfiylik sozlamasini yoqqan (forward orqali ID ko‘rinmaydi).\n\n` +
            `Iltimos, u @harajatttt_bot ga **/start** yuborsin — bot unga o‘z ID raqamini ko‘rsatadi. Shu raqamni bu yerga yozing (masalan: \`8000183783 ${fwd.sender_user_name}\`).`,
          { parse_mode: 'Markdown' }
        );
        return;
      }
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
        role: targetRole,
      });
      await deps.cashService.getOrCreateEmployeeCashAccount(created);
      clearPendingStep(ctx.from.id);

      await ctx.reply(
        `✅ *${targetRole === 'ADMIN' ? 'Yangi Admin (Boshliq)' : 'Yangi xodim'} qo‘shildi!*\n\n` +
          `• Ism: *${created.fullName}*\n` +
          `• Telegram ID: \`${created.telegramId.toString()}\`\n` +
          `• Rol: ${targetRole === 'ADMIN' ? '👑 Admin (Boshliq)' : '👤 Xodim'}\n` +
          `• Shaxsiy naqd kassa avtomatik ochildi.\n\n` +
          `Endi u botga /start yuborsa, barcha kassa bildirishnomalari unga ham boradi.`,
        { parse_mode: 'Markdown' }
      );
    } catch (err) {
      clearPendingStep(ctx.from.id);
      await ctx.reply(formatError(err));
    }
  });

  return composer;
}
