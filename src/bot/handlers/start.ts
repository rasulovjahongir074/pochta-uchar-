import { Composer } from 'grammy';
import { BotContext } from '../../types/bot';
import { buildMainMenuKeyboard } from '../keyboards/main-menu';

export function createStartHandlers(): Composer<BotContext> {
  const composer = new Composer<BotContext>();

  composer.command('start', async (ctx) => {
    const user = ctx.authUser!;
    const roleLabel = user.role === 'ADMIN' ? 'Administrator' : 'Xodim';

    await ctx.reply(
      `Assalomu alaykum, ${user.fullName}!\n` +
        `UCHAR EXPRESS AI tizimiga xush kelibsiz.\n\n` +
        `🏢 Filial: ${user.branchName}\n` +
        `👤 Rol: ${roleLabel}\n\n` +
        `Kerakli bo‘limni tanlang:`,
      {
        reply_markup: buildMainMenuKeyboard(user.role),
      }
    );
  });

  composer.command('me', async (ctx) => {
    const user = ctx.authUser!;
    const roleLabel = user.role === 'ADMIN' ? 'Administrator' : 'Xodim';

    await ctx.reply(
      `👤 Profil ma’lumotlari:\n` +
        `• Ism: ${user.fullName}\n` +
        `• Telegram ID: ${user.telegramId.toString()}\n` +
        `• Rol: ${roleLabel}\n` +
        `• Filial: ${user.branchName}\n` +
        `• Holat: ${user.isActive ? 'Faol' : 'Faol emas'}`
    );
  });

  composer.command('help', async (ctx) => {
    await ctx.reply(
      `ℹ️ UCHAR EXPRESS AI — yordam\n\n` +
        `Buyruqlar:\n` +
        `/start — Asosiy menyuni ochish\n` +
        `/me — Shaxsiy profil va rol ma’lumotlari\n` +
        `/help — Yordam\n\n` +
        `Pastdagi tugmalar orqali kerakli bo‘limni tanlashingiz mumkin.`
    );
  });

  return composer;
}
