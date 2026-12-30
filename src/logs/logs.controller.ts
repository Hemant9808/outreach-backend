import { Controller, Get, Param, Query } from '@nestjs/common';
import { LogsService } from './logs.service';

function parseOptionalInt(value: unknown): number | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseOptionalDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const trimmed = value.trim();
  const hasTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  const normalized =
    !hasTimezone && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(trimmed)
      ? `${trimmed.replace(' ', 'T')}Z`
      : trimmed;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

@Controller('logs')
export class LogsController {
  constructor(private readonly logs: LogsService) {}

  @Get()
  list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('category') category?: string,
    @Query('level') level?: string,
    @Query('callId') callId?: string,
    @Query('apiUserId') apiUserId?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
  ) {
    return this.logs.listLogs({
      page: parseOptionalInt(page),
      limit: parseOptionalInt(limit),
      category,
      level,
      callId,
      apiUserId,
      from: parseOptionalDate(from),
      to: parseOptionalDate(to),
      search,
    });
  }

  @Get('errors/grouped')
  grouped(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('category') category?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
  ) {
    return this.logs.listGroupedErrors({
      page: parseOptionalInt(page),
      limit: parseOptionalInt(limit),
      category,
      from: parseOptionalDate(from),
      to: parseOptionalDate(to),
      search,
    });
  }

  @Get('call/:callId')
  byCall(@Param('callId') callId: string) {
    return this.logs.getLogsByCallId(callId);
  }
}
