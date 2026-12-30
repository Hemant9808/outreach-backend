import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Request, Response } from 'express';
import { pinoHttp } from 'pino-http';
import { serializeErrorForLog } from '../utils/httpError';
import { isLogViewerPath, sanitizeInboundPath } from '../utils/logPaths';
import { LogCategory, logger } from '../utils/logger';
import { getRequestContext } from '../utils/requestContext';
import { sanitizePayload } from '../utils/apiLogger';

const REDACTED_ROUTE_PREFIXES = ['/settings/email', '/settings/mcp', '/mcp', '/profile'];

function shouldRedactBody(url: string | undefined): boolean {
  if (!url) return false;
  return REDACTED_ROUTE_PREFIXES.some((prefix) => url.startsWith(prefix));
}

function isMultipart(req: Request): boolean {
  const contentType = req.headers['content-type'];
  return typeof contentType === 'string' && contentType.includes('multipart/form-data');
}

export const requestLoggerMiddleware = pinoHttp({
  logger,
  autoLogging: {
    ignore: (req: IncomingMessage) => {
      if (req.method === 'OPTIONS') return true;
      const url = (req as unknown as Request).originalUrl || req.url || '';
      return isLogViewerPath(url);
    },
  },
  customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) => {
    if (res.statusCode >= 500 || err) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  serializers: {
    req(req: IncomingMessage) {
      const expressReq = req as unknown as Request;
      const rawUrl = expressReq.originalUrl || expressReq.url;
      const url = sanitizeInboundPath(rawUrl);
      const redact = shouldRedactBody(rawUrl) || isMultipart(expressReq);
      return {
        method: expressReq.method,
        url,
        remoteAddress: expressReq.ip || expressReq.socket?.remoteAddress,
        body: redact ? '[redacted]' : sanitizePayload(expressReq.body),
      };
    },
    res(res: ServerResponse) {
      if (res.statusCode < 400) return undefined;
      return { statusCode: res.statusCode };
    },
  },
  customProps: (_req: IncomingMessage, res: ServerResponse) => {
    const expressRes = res as unknown as Response;
    const ctx = getRequestContext();
    const statusCode = res.statusCode;
    let category = LogCategory.HTTP_REQUEST;
    if (statusCode >= 500) category = LogCategory.HTTP_ERROR_500;
    else if (statusCode >= 400) category = LogCategory.HTTP_CLIENT_ERROR;

    const props: Record<string, unknown> = {
      category,
      ...(ctx?.callId ? { callId: ctx.callId } : {}),
      ...(ctx?.inboundMethod ? { inboundMethod: ctx.inboundMethod } : {}),
      ...(ctx?.inboundPath ? { inboundPath: ctx.inboundPath } : {}),
      ...(ctx?.inboundRequestLogRef ? { inboundRequestLogRef: ctx.inboundRequestLogRef } : {}),
      ...(ctx?.apiUserId ? { apiUserId: ctx.apiUserId } : {}),
      ...(ctx?.apiUserKind ? { apiUserKind: ctx.apiUserKind } : {}),
    };

    if (typeof (res as ServerResponse & { responseTime?: number }).responseTime === 'number') {
      props.responseTime = (res as ServerResponse & { responseTime?: number }).responseTime;
    }

    if (statusCode >= 400 && expressRes.locals?.error) {
      props.data = serializeErrorForLog(expressRes.locals.error);
    }
    return props;
  },
});
