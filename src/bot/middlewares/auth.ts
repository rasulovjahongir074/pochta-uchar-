import { NextFunction } from 'grammy';
import { BotContext } from '../../types/bot';
import { UserService } from '../../modules/users/user.service';
import { getLogger } from '../../utils/logger';

export const UNAUTHORIZED_MESSAGE =
  '⛔ Siz tizimda ro‘yxatdan o‘tmagansiz yoki hisobingiz faol emas.\n' +
  'Kirish uchun administratorga murojaat qiling.';

export function createAuthMiddleware(userService: UserService) {
  const logger = getLogger();

  return async (ctx: BotContext, next: NextFunction): Promise<void> => {
    const fromId = ctx.from?.id;

    if (!fromId) {
      logger.warn({ updateId: ctx.update.update_id }, 'Update without sender id');
      return;
    }

    const user = await userService.authenticateByTelegramId(fromId);
    if (!user) {
      logger.warn({ telegramId: fromId }, 'Unauthorized Telegram access attempt');
      if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery({
          text: `Ruxsat yo‘q. Sizning ID: ${fromId}`,
          show_alert: true,
        });
      } else if (ctx.message) {
        await ctx.reply(
          `${UNAUTHORIZED_MESSAGE}\n\n🆔 Sizning Telegram ID ingiz: \`${fromId}\`\n` +
            `_(Ushbu raqamni administratorga yuboring)_`,
          { parse_mode: 'Markdown' }
        );
      }
      return;
    }

    ctx.authUser = user;
    await next();
  };
}
