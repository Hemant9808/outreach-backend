import crypto from 'node:crypto';

const DEFAULT_WINDOW_MS = 5_000;

function getWindowMs(): number {
  const parsed = Number(process.env.DUPLICATE_REQUEST_WINDOW_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_WINDOW_MS;
}

export function sortedJson(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  const seen = new WeakSet<object>();
  const normalize = (node: unknown): unknown => {
    if (node === null || typeof node !== 'object') return node;
    if (seen.has(node)) return '[Circular]';
    seen.add(node);
    if (Array.isArray(node)) return node.map(normalize);
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(node as Record<string, unknown>).sort()) {
      sorted[key] = normalize((node as Record<string, unknown>)[key]);
    }
    return sorted;
  };
  try {
    return JSON.stringify(normalize(value));
  } catch {
    return String(value);
  }
}

export function generateCallId(ip: string, method: string, url: string, body: unknown): string {
  const normBody = body !== null && typeof body === 'object' ? sortedJson(body) : String(body ?? '');
  const raw = `${ip}|${method.toUpperCase()}|${url}|${normBody}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

interface CallWindowEntry {
  timestamps: number[];
  cleanupTimer?: NodeJS.Timeout;
}

const callWindows = new Map<string, CallWindowEntry>();

export interface DuplicateTrackResult {
  isDuplicate: boolean;
  countInWindow: number;
  timeSinceLastCallMs: number | null;
  timestamps: number[];
  windowMs: number;
}

export function trackCall(callId: string): DuplicateTrackResult {
  const now = Date.now();
  const windowMs = getWindowMs();
  const cutoff = now - windowMs;
  let entry = callWindows.get(callId);
  if (!entry) {
    entry = { timestamps: [] };
    callWindows.set(callId, entry);
  }

  entry.timestamps = entry.timestamps.filter((ts) => ts >= cutoff);
  const previousTimestamp =
    entry.timestamps.length > 0 ? entry.timestamps[entry.timestamps.length - 1] : null;
  const isDuplicate = previousTimestamp !== null;
  const timeSinceLastCallMs = previousTimestamp !== null ? now - previousTimestamp : null;
  entry.timestamps.push(now);

  if (entry.cleanupTimer) clearTimeout(entry.cleanupTimer);
  entry.cleanupTimer = setTimeout(() => {
    const current = callWindows.get(callId);
    if (!current) return;
    const active = current.timestamps.filter((ts) => ts >= Date.now() - windowMs);
    if (active.length === 0) callWindows.delete(callId);
    else current.timestamps = active;
  }, windowMs + 50);
  entry.cleanupTimer.unref?.();

  return {
    isDuplicate,
    countInWindow: entry.timestamps.length,
    timeSinceLastCallMs,
    timestamps: [...entry.timestamps],
    windowMs,
  };
}
