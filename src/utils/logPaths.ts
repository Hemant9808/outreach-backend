const LOG_VIEWER_PREFIX = '/logs';

export function isLogViewerPath(url: string | undefined): boolean {
  if (!url) return false;
  const path = url.split('?')[0] || url;
  return path === LOG_VIEWER_PREFIX || path.startsWith(`${LOG_VIEWER_PREFIX}/`);
}

export function sanitizeInboundPath(url: string | undefined): string {
  if (!url) return '';
  const [path, query] = url.split('?');
  let sanitized = path || url;
  if (sanitized.startsWith('/mcp/') && sanitized !== '/mcp/') {
    sanitized = '/mcp/[redacted]';
  }
  if (!query) return sanitized;
  const params = new URLSearchParams(query);
  if (params.has('key')) params.set('key', '[redacted]');
  const nextQuery = params.toString();
  return nextQuery ? `${sanitized}?${nextQuery}` : sanitized;
}
