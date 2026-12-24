import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env';

describe('Environment validation', () => {
  it('validates a complete valid environment', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      PORT: '4000',
      LOG_LEVEL: 'info',
      BOT_TOKEN: '123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ',
      ADMIN_TELEGRAM_IDS: '111222333, 444555666',
      DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/uchar_express',
    });

    expect(env.NODE_ENV).toBe('production');
    expect(env.PORT).toBe(4000);
    expect(env.ADMIN_TELEGRAM_IDS).toEqual(['111222333', '444555666']);
  });

  it('rejects missing BOT_TOKEN or invalid DATABASE_URL', () => {
    expect(() =>
      parseEnv({
        BOT_TOKEN: 'short',
        DATABASE_URL: 'mysql://localhost:3306/db',
      })
    ).toThrow(/Environment o‘zgaruvchilarida xatolik/);
  });
});
