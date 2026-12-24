import pino, { Logger } from 'pino';

let loggerInstance: Logger | null = null;

export function createLogger(options?: { level?: string; nodeEnv?: string }): Logger {
  const level = options?.level ?? process.env.LOG_LEVEL ?? 'info';
  const nodeEnv = options?.nodeEnv ?? process.env.NODE_ENV ?? 'development';

  return pino({
    level,
    redact: {
      paths: [
        'BOT_TOKEN',
        'OPENAI_API_KEY',
        'DATABASE_URL',
        'DIRECT_URL',
        '*.token',
        '*.apiKey',
        '*.password',
      ],
      censor: '[REDACTED]',
    },
    ...(nodeEnv === 'development'
      ? {
          transport: {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'SYS:yyyy-mm-dd HH:MM:ss',
              ignore: 'pid,hostname',
            },
          },
        }
      : {}),
  });
}

export function getLogger(): Logger {
  if (!loggerInstance) {
    loggerInstance = createLogger();
  }
  return loggerInstance;
}
