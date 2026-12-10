import pino from 'pino';
import { env } from './env.ts';

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: 'kaswa-bot' },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export function createChildLogger(moduleName: string) {
  return logger.child({ module: moduleName });
}
