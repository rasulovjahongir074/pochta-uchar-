import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../src/bot/middlewares/rate-limit';

describe('RateLimiter', () => {
  it('blocks requests exceeding the window limit and resets after window', () => {
    const limiter = new RateLimiter(2, 1000);

    expect(limiter.consume(101, 1000).allowed).toBe(true);
    expect(limiter.consume(101, 1100).allowed).toBe(true);

    const blocked = limiter.consume(101, 1200);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(800);

    const afterReset = limiter.consume(101, 2001);
    expect(afterReset.allowed).toBe(true);
  });
});
