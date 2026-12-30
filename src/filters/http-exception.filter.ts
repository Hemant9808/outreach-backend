import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { HttpError, serializeErrorForLog } from '../utils/httpError';
import { sanitizeInboundPath } from '../utils/logPaths';
import { LogCategory, logger } from '../utils/logger';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    res.locals.error = err;

    let statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: unknown = {
      statusCode,
      message: 'Internal server error',
    };

    if (err instanceof HttpException) {
      statusCode = err.getStatus();
      body = err.getResponse();
    } else if (err instanceof HttpError) {
      statusCode = err.statusCode;
      body = {
        statusCode,
        message: err.message,
        ...(err.code ? { code: err.code } : {}),
      };
    }

    const url = sanitizeInboundPath(req.originalUrl || req.url);
    const logPayload = {
      category: statusCode >= 500 ? LogCategory.HTTP_ERROR_500 : LogCategory.HTTP_CLIENT_ERROR,
      data: {
        statusCode,
        method: req.method,
        url,
        ...serializeErrorForLog(err),
      },
    };

    if (statusCode >= 500) {
      logger.error(logPayload, `HTTP ${statusCode} ${req.method} ${url}`);
    } else {
      logger.warn(logPayload, `HTTP ${statusCode} ${req.method} ${url}`);
    }

    if (typeof body === 'string') {
      res.status(statusCode).json({ statusCode, message: body });
      return;
    }
    res.status(statusCode).json(body);
  }
}
