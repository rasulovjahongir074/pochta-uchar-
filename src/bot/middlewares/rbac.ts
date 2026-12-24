import { NextFunction } from 'grammy';
import { BotContext, RoleName } from '../../types/bot';

export function hasRole(ctx: BotContext, allowedRoles: readonly RoleName[]): boolean {
  if (!ctx.authUser) {
    return false;
  }
  return allowedRoles.includes(ctx.authUser.role);
}

export function requireRole(...allowedRoles: RoleName[]) {
  return async (ctx: BotContext, next: NextFunction): Promise<void> => {
    if (!hasRole(ctx, allowedRoles)) {
      const msg = '⛔ Sizda ushbu bo‘limga kirish huquqi yo‘q.';
      if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery({ text: msg, show_alert: true });
      } else if (ctx.message) {
        await ctx.reply(msg);
      }
      return;
    }

    await next();
  };
}
