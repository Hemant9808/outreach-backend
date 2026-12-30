import { HttpException } from '@nestjs/common';

const MAX_CAUSE_DEPTH = 5;
const MAX_RESPONSE_DATA_CHARS = 4_000;

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code?: string;
  readonly cause?: unknown;

  constructor(statusCode: number, message: string, options?: { code?: string; cause?: unknown }) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = options?.code;
    this.cause = options?.cause;
  }
}

function truncateString(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}…[truncated]`;
}

function sanitizeResponseData(data: unknown): unknown {
  if (data === undefined) return undefined;
  if (typeof data === 'string') return truncateString(data, MAX_RESPONSE_DATA_CHARS);
  try {
    const serialized = JSON.stringify(data);
    if (serialized.length <= MAX_RESPONSE_DATA_CHARS) return data;
    return truncateString(serialized, MAX_RESPONSE_DATA_CHARS);
  } catch {
    return '[unserializable response data]';
  }
}

function extractErrorFields(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { message: String(err) };

  const record = err as Error & {
    code?: unknown;
    errorCode?: unknown;
    meta?: unknown;
    clientVersion?: unknown;
    status?: unknown;
    response?: { status?: unknown; statusText?: unknown; data?: unknown };
  };

  const out: Record<string, unknown> = {
    name: record.name,
    message: record.message,
    stack: record.stack,
  };

  if (record.code !== undefined) out.code = record.code;
  if (record.errorCode !== undefined) out.errorCode = record.errorCode;
  if (record.meta !== undefined) out.meta = record.meta;
  if (record.clientVersion !== undefined) out.clientVersion = record.clientVersion;
  if (err instanceof HttpException) {
    out.statusCode = err.getStatus();
    out.response = sanitizeResponseData(err.getResponse());
  } else if (record.status !== undefined) {
    out.status = record.status;
  }
  if (record.response && typeof record.response === 'object') {
    const resObj: Record<string, unknown> = {};
    if (record.response.status !== undefined) resObj.status = record.response.status;
    if (record.response.statusText !== undefined) resObj.statusText = record.response.statusText;
    if (record.response.data !== undefined) resObj.data = sanitizeResponseData(record.response.data);
    if (Object.keys(resObj).length > 0) out.response = resObj;
  }

  return out;
}

function findRootCause(err: unknown): { root: unknown; chain: Record<string, unknown>[] } {
  const seen = new Set<unknown>();
  const chain: Record<string, unknown>[] = [];
  let current: unknown = err;
  let depth = 0;

  while (
    current &&
    typeof current === 'object' &&
    'cause' in current &&
    (current as { cause?: unknown }).cause !== undefined &&
    depth < MAX_CAUSE_DEPTH
  ) {
    const next = (current as { cause?: unknown }).cause;
    if (seen.has(next)) break;
    seen.add(next);
    chain.push(extractErrorFields(next));
    current = next;
    depth += 1;
  }

  return { root: current, chain };
}

export function serializeErrorForLog(err: unknown): Record<string, unknown> {
  if (err instanceof HttpError && err.cause !== undefined) {
    const { root, chain } = findRootCause(err);
    const rootFields = extractErrorFields(root);
    return {
      ...rootFields,
      clientCode: err.code,
      clientMessage: err.message,
      wrapperStack: err.stack,
      ...(chain.length > 1 ? { causeChain: chain } : {}),
    };
  }

  const base = extractErrorFields(err);
  const { chain } = findRootCause(err);
  if (chain.length > 0) {
    base.cause = chain.length === 1 ? chain[0] : chain;
  }
  return base;
}
