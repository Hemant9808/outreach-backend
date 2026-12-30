import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';

function key() {
  const secret = process.env.SETTINGS_SECRET || process.env.DATABASE_URL || 'outreach-desk-local';
  return createHash('sha256').update(secret).digest();
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

export function decrypt(payload: string): string {
  const [iv, tag, data] = payload.split('.').map((p) => Buffer.from(p, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function isEncryptedPayload(payload: string): boolean {
  const parts = payload.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) return false;
  try {
    const [iv, tag, data] = parts.map((part) => Buffer.from(part, 'base64'));
    return iv.length === 12 && tag.length === 16 && data.length > 0;
  } catch {
    return false;
  }
}

export function readSmtpPassword(stored: string): string {
  if (!stored) return '';
  if (!isEncryptedPayload(stored)) return stored;
  try {
    return decrypt(stored);
  } catch {
    return '';
  }
}
