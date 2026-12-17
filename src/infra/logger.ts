// src/utils/logger.ts
// Structured JSON logger using pino.
// Reads LOG_LEVEL at load through the config readers (plan 27-16, AC-26; 27-19 moves the read into init).
import pino from 'pino';
import { readEnvText } from '../config/envNumber.ts';

export const logger = pino({
    level: readEnvText('LOG_LEVEL') || 'info',
    timestamp: pino.stdTimeFunctions.isoTime,
    base: undefined,
});
