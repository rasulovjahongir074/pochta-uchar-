import { NextFunction } from 'grammy';
import { BotContext } from '../../types/bot';

interface Bucket {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private readonly buckets = new Map<number, Bucket>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number
  ) {}

  consume(userId: number, now: number = Date.now()): { allowed: boolean; retryAfterMs: number } {
    const existing = this.buckets.get(userId);

    if (!existing || now >= existing.resetAt) {
      this.buckets.set(userId, { count: 1, resetAt: now + this.windowMs });
      return { allowed: true, retryAfterMs: 0 };
    }

    if (existing.count >= this.maxRequests) {
      return { allowed: false, retryAfterMs: existing.resetAt - now };
    }

    existing.count += 1;
    return { allowed: true, retryAfterMs: 0 };
  }
}

export function createRateLimitMiddleware(maxRequests: number, windowMs: number) {
  const limiter = new RateLimiter(maxRequests, windowMs);

  return async (ctx: BotContext, next: NextFunction): Promise<void> => {
    const userId = ctx.from?.id;
    if (!userId) {
      return;
    }

    const { allowed, retryAfterMs } = limiter.consume(userId);
    if (!allowed) {
      const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
      if (ctx.callbackQuery) {
        await ctx.answerCallbackQuery({
          text: `Juda ko‘p so‘rov. ${seconds} soniyadan keyin urinib ko‘ring.`,
          show_alert: true,
        });
      } else if (ctx.message) {
        await ctx.reply(`⏳ Juda ko‘p so‘rov yuborildi. Iltimos, ${seconds} soniyadan keyin qayta urinib ko‘ring.`);
      }
      return;
    }

    await next();
  };
}
