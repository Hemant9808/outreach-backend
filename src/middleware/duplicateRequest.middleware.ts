import crypto from 'node:crypto';
import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { LocalUserService } from '../user/local-user.service';
import { generateCallId, trackCall } from '../utils/duplicateRequestTracker';
import { isLogViewerPath, sanitizeInboundPath } from '../utils/logPaths';
import { LogCategory, logger } from '../utils/logger';
import { runWithRequestContext, setAuthenticatedUserContext } from '../utils/requestContext';

function resolveClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0 && forwarded[0]) {
    return forwarded[0].split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

@Injectable()
export class DuplicateRequestMiddleware implements NestMiddleware {
  constructor(private readonly localUser: LocalUserService) {}

  use(req: Request, _res: Response, next: NextFunction): void {
    if (req.method === 'OPTIONS') {
      next();
      return;
    }

    const ip = resolveClientIp(req);
    const method = req.method;
    const url = sanitizeInboundPath(req.originalUrl || req.url);
    const callId = generateCallId(ip, method, url, req.body);
    const inboundRequestLogRef = crypto.randomUUID();

    runWithRequestContext(
      { callId, inboundMethod: method, inboundPath: url, inboundRequestLogRef },
      () => {
        void this.attachUser()
          .catch(() => undefined)
          .finally(() => {
            if (!isLogViewerPath(url)) {
              const result = trackCall(callId);
              if (result.isDuplicate) {
                logger.warn(
                  {
                    category: LogCategory.DUPLICATE_REQUEST,
                    data: {
                      callId,
                      ip,
                      method,
                      url,
                      countInWindow: result.countInWindow,
                      timeSinceLastCallMs: result.timeSinceLastCallMs,
                      timestamps: result.timestamps,
                      windowMs: result.windowMs,
                    },
                  },
                  `Duplicate request detected for ${method} ${url}`,
                );
              }
            }
            next();
          });
      },
    );
  }

  private async attachUser(): Promise<void> {
    const userId = await this.localUser.id();
    setAuthenticatedUserContext(String(userId), 'USER');
  }
}
