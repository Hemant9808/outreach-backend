import { existsSync } from 'node:fs';
import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import pino, { type LoggerOptions, type TransportTargetOptions } from 'pino';
import { getRequestContext } from './requestContext';

loadEnv();

export enum LogCategory {
  HTTP_REQUEST = 'HTTP_REQUEST',
  HTTP_ERROR_500 = 'HTTP_ERROR_500',
  HTTP_CLIENT_ERROR = 'HTTP_CLIENT_ERROR',
  UNHANDLED_EXCEPTION = 'UNHANDLED_EXCEPTION',
  DUPLICATE_REQUEST = 'DUPLICATE_REQUEST',
  MAIL_API_CALL = 'MAIL_API_CALL',
  GEMINI_API_CALL = 'GEMINI_API_CALL',
  CLOUDINARY_API_CALL = 'CLOUDINARY_API_CALL',
  MCP = 'MCP',
  CAMPAIGN = 'CAMPAIGN',
  LEAD = 'LEAD',
  CONTACT = 'CONTACT',
  SETTINGS = 'SETTINGS',
  USER = 'USER',
  GENERAL = 'GENERAL',
}

const isProduction = process.env.NODE_ENV === 'production';
const level = isProduction ? 'info' : 'debug';

const localTransportPath = path.resolve(__dirname, 'pinoMysqlTransport.cjs');
const srcTransportPath = path.resolve(process.cwd(), 'src/utils/pinoMysqlTransport.cjs');
const mysqlTransportPath = existsSync(localTransportPath) ? localTransportPath : srcTransportPath;

const baseOptions: LoggerOptions = {
  level,
  timestamp: pino.stdTimeFunctions.isoTime,
  mixin() {
    const ctx = getRequestContext();
    if (!ctx) return {};
    const fields: Record<string, unknown> = {};
    if (ctx.callId) fields.callId = ctx.callId;
    if (ctx.inboundMethod) fields.inboundMethod = ctx.inboundMethod;
    if (ctx.inboundPath) fields.inboundPath = ctx.inboundPath;
    if (ctx.inboundRequestLogRef) fields.inboundRequestLogRef = ctx.inboundRequestLogRef;
    if (ctx.apiUserId) fields.apiUserId = ctx.apiUserId;
    if (ctx.apiUserKind) fields.apiUserKind = ctx.apiUserKind;
    return fields;
  },
};

function createLogger() {
  const targets: TransportTargetOptions[] = [];
  const databaseUrl = process.env.DATABASE_URL;

  if (databaseUrl && existsSync(mysqlTransportPath)) {
    targets.push({
      target: mysqlTransportPath,
      level,
      options: { databaseUrl },
    });
  }

  if (!isProduction) {
    targets.push({
      target: 'pino-pretty',
      level,
      options: {
        colorize: true,
        translateTime: 'SYS:standard',
        ignore: 'pid,hostname',
      },
    });
  }

  if (targets.length === 0) return pino(baseOptions);

  try {
    const transport = pino.transport({ targets });
    transport.on('error', (err: unknown) => {
      process.stderr.write(`[logger] transport error, falling back to stdout: ${String(err)}\n`);
    });
    return pino(baseOptions, transport);
  } catch (err) {
    process.stderr.write(`[logger] failed to initialize transport, using stdout: ${String(err)}\n`);
    return pino(baseOptions);
  }
}

export const logger = createLogger();
