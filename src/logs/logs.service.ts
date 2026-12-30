import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LogCategory } from '../utils/logger';

export interface ListLogsParams {
  page?: number;
  limit?: number;
  category?: string;
  level?: string;
  callId?: string;
  apiUserId?: string;
  from?: Date;
  to?: Date;
  search?: string;
}

const VALID_CATEGORIES = new Set<string>(Object.values(LogCategory));
const VALID_LEVELS = new Set<string>(['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'FATAL']);

@Injectable()
export class LogsService {
  constructor(private readonly prisma: PrismaService) {}

  async listLogs(params: ListLogsParams) {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(200, Math.max(1, params.limit ?? 50));
    const skip = (page - 1) * limit;
    const where: Prisma.AppLogWhereInput = {};

    if (params.category && VALID_CATEGORIES.has(params.category)) {
      where.category = params.category;
    }
    const normalizedLevel = params.level?.trim().toUpperCase();
    if (normalizedLevel && VALID_LEVELS.has(normalizedLevel)) {
      where.levelLabelName = normalizedLevel;
    }
    if (params.callId) where.callId = params.callId;
    if (params.apiUserId) where.apiUserId = params.apiUserId;
    if (params.from || params.to) {
      where.time = {
        ...(params.from ? { gte: params.from } : {}),
        ...(params.to ? { lte: params.to } : {}),
      };
    }
    if (params.search) {
      where.OR = [
        { msg: { contains: params.search } },
        { inboundPath: { contains: params.search } },
        { operation: { contains: params.search } },
      ];
    }

    const [items, total] = await Promise.all([
      this.prisma.appLog.findMany({
        where,
        orderBy: [{ time: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.appLog.count({ where }),
    ]);

    return {
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }

  async getLogsByCallId(callId: string) {
    const rows = await this.prisma.appLog.findMany({
      where: { callId },
      orderBy: [{ time: 'asc' }, { id: 'asc' }],
    });

    const items = rows.map((row, index) => {
      const prev = index > 0 ? rows[index - 1] : null;
      const gapFromPreviousMs = prev ? row.time.getTime() - prev.time.getTime() : null;
      return { ...row, gapFromPreviousMs };
    });

    return { callId, count: items.length, items };
  }

  async listGroupedErrors(params: ListLogsParams) {
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(200, Math.max(1, params.limit ?? 50));
    const offset = (page - 1) * limit;
    const conditions: Prisma.Sql[] = [Prisma.sql`level >= 50`];

    if (params.category && VALID_CATEGORIES.has(params.category)) {
      conditions.push(Prisma.sql`category = ${params.category}`);
    }
    if (params.from) conditions.push(Prisma.sql`time >= ${params.from}`);
    if (params.to) conditions.push(Prisma.sql`time <= ${params.to}`);
    if (params.search) {
      const pattern = `%${params.search}%`;
      conditions.push(
        Prisma.sql`(msg LIKE ${pattern} OR inboundPath LIKE ${pattern} OR operation LIKE ${pattern})`,
      );
    }

    const whereSql = Prisma.join(conditions, ' AND ');

    const [rows, countRows] = await Promise.all([
      this.prisma.$queryRaw<
        {
          category: string;
          inboundMethod: string | null;
          inboundPath: string | null;
          operation: string | null;
          msg: string;
          count: bigint | number;
          firstSeen: Date;
          lastSeen: Date;
        }[]
      >`
        SELECT
          category,
          inboundMethod,
          inboundPath,
          operation,
          msg,
          COUNT(*) AS count,
          MIN(time) AS firstSeen,
          MAX(time) AS lastSeen
        FROM app_logs
        WHERE ${whereSql}
        GROUP BY category, inboundMethod, inboundPath, operation, msg
        ORDER BY lastSeen DESC
        LIMIT ${limit} OFFSET ${offset}
      `,
      this.prisma.$queryRaw<{ total: bigint | number }[]>`
        SELECT COUNT(*) AS total FROM (
          SELECT 1
          FROM app_logs
          WHERE ${whereSql}
          GROUP BY category, inboundMethod, inboundPath, operation, msg
        ) grouped_errors
      `,
    ]);

    const total = Number(countRows[0]?.total ?? 0);
    return {
      items: rows.map((row) => ({
        category: row.category,
        inboundMethod: row.inboundMethod,
        inboundPath: row.inboundPath,
        operation: row.operation,
        msg: row.msg,
        count: Number(row.count),
        firstSeen: row.firstSeen,
        lastSeen: row.lastSeen,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    };
  }
}
