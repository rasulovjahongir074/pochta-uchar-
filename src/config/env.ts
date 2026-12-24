import { z } from 'zod';
import dotenv from 'dotenv';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  BOT_TOKEN: z.string().min(10, 'BOT_TOKEN kamida 10 ta belgidan iborat bo‘lishi kerak'),
  ADMIN_TELEGRAM_IDS: z
    .string()
    .default('')
    .transform((val) =>
      val
        .split(',')
        .map((id) => id.trim())
        .filter((id) => /^\d+$/.test(id))
    ),
  DEFAULT_BRANCH_NAME: z.string().min(2).default('UCHAR EXPRESS Asosiy Filial'),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL ko‘rsatilishi shart')
    .refine(
      (val) => val.startsWith('postgresql://') || val.startsWith('postgres://'),
      'DATABASE_URL postgresql:// yoki postgres:// bilan boshlanishi kerak'
    ),
  DIRECT_URL: z.string().optional(),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60000),
  ADMIN_WEB_PASSWORD: z.string().min(4).default('admin1234'),
  SESSION_SECRET: z.string().min(8).default('uchar-express-secret-key'),
  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_BASE_URL: z.string().optional().default(''),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
});

export type Env = z.infer<typeof envSchema>;

export function parseEnv(rawEnv: Record<string, string | undefined> = process.env): Env {
  const result = envSchema.safeParse(rawEnv);

  if (!result.success) {
    const formattedErrors = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Environment o‘zgaruvchilarida xatolik:\n${formattedErrors}`);
  }

  return result.data;
}

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (!cachedEnv) {
    cachedEnv = parseEnv();
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
