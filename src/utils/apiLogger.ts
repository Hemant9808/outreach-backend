import { LogCategory, logger } from './logger';

const MAX_PAYLOAD_CHARS = 20_000;

export type ApiProvider = 'MAIL' | 'GEMINI' | 'CLOUDINARY';

const PROVIDER_CATEGORY_MAP: Record<ApiProvider, LogCategory> = {
  MAIL: LogCategory.MAIL_API_CALL,
  GEMINI: LogCategory.GEMINI_API_CALL,
  CLOUDINARY: LogCategory.CLOUDINARY_API_CALL,
};

export interface LogApiCallInput {
  provider: ApiProvider;
  operation: string;
  requestPayload?: unknown;
  responsePayload?: unknown;
  error?: unknown;
  durationMs?: number;
}

function truncateString(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  return `${value.slice(0, maxChars)}…[truncated]`;
}

export function sanitizePayload(payload: unknown): unknown {
  if (payload === undefined) return undefined;
  if (typeof payload === 'string') return truncateString(payload, MAX_PAYLOAD_CHARS);
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length <= MAX_PAYLOAD_CHARS) return payload;
    return truncateString(serialized, MAX_PAYLOAD_CHARS);
  } catch {
    return '[unserializable payload]';
  }
}

function formatError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    const errWithCode = error as Error & { code?: unknown };
    return {
      name: error.name,
      message: error.message,
      ...(errWithCode.code !== undefined ? { code: errWithCode.code } : {}),
      stack: error.stack,
    };
  }
  try {
    return { raw: JSON.stringify(error) };
  } catch {
    return { raw: String(error) };
  }
}

function resolveErrorResponsePayload(responsePayload: unknown, error: unknown): unknown {
  if (responsePayload !== undefined) return responsePayload;
  if (error && typeof error === 'object' && 'response' in error) {
    const response = (error as { response?: { data?: unknown; status?: unknown; statusText?: unknown } }).response;
    if (response) {
      if (response.data !== undefined) return response.data;
      return { httpStatus: response.status, statusText: response.statusText };
    }
  }
  return undefined;
}

export function logApiCall(input: LogApiCallInput): void {
  const { provider, operation, requestPayload, responsePayload, error, durationMs } = input;
  const category = PROVIDER_CATEGORY_MAP[provider] ?? LogCategory.GENERAL;
  const logPayload: Record<string, unknown> = {
    category,
    operation,
    ...(durationMs !== undefined ? { durationMs } : {}),
  };

  if (requestPayload !== undefined) {
    logPayload.outboundRequest = sanitizePayload(requestPayload);
  }

  if (error) {
    const resolvedResponse = resolveErrorResponsePayload(responsePayload, error);
    if (resolvedResponse !== undefined) {
      logPayload.outboundResponse = sanitizePayload(resolvedResponse);
    }
    logPayload.data = formatError(error);
    logger.error(logPayload, `${provider} API call failed: ${operation}`);
  } else {
    logger.info(logPayload, `${provider} API call succeeded: ${operation}`);
  }
}
