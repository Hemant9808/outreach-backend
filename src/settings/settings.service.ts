import { BadRequestException, Injectable } from '@nestjs/common';
import { readSmtpPassword } from '../common/utils/crypto';
import { isResendSettings, MailService, RESEND_HOST, RESEND_USERNAME, SmtpConfig } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { logApiCall } from '../utils/apiLogger';

export type EmailSettingsInput = {
  provider?: string;
  host?: string;
  port?: number | string;
  secure?: boolean;
  username?: string;
  password?: string;
  fromName?: string;
  fromEmail?: string;
  replyTo?: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  async getEmail(userId: number) {
    const s = await this.prisma.emailSettings.findUnique({ where: { userId } });
    if (!s) return { configured: false, hasPassword: false, password: '', provider: 'resend' as const };
    const password = readSmtpPassword(s.passwordEnc);
    const provider = isResendSettings(s.host, s.username) ? 'resend' : 'smtp';
    return {
      configured: true,
      provider,
      host: s.host,
      port: s.port,
      secure: s.secure,
      username: s.username,
      password,
      hasPassword: Boolean(password),
      fromName: s.fromName,
      fromEmail: s.fromEmail,
      replyTo: s.replyTo,
      verifiedAt: s.verifiedAt,
      updatedAt: s.updatedAt,
    };
  }

  async saveEmail(userId: number, input: EmailSettingsInput) {
    const existing = await this.prisma.emailSettings.findUnique({ where: { userId } });
    const cfg = this.normalize(input, this.fallbackPassword(existing, input));

    const data = {
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      username: cfg.username,
      fromName: cfg.fromName,
      fromEmail: cfg.fromEmail,
      replyTo: cfg.replyTo,
      verifiedAt: null,
      ...(cfg.password !== 'keep' ? { passwordEnc: cfg.password } : {}),
    };

    if (existing) {
      await this.prisma.emailSettings.update({ where: { userId }, data });
    } else {
      await this.prisma.emailSettings.create({
        data: { ...data, userId, passwordEnc: cfg.password },
      });
    }
    return this.getEmail(userId);
  }

  async testEmail(userId: number, input: EmailSettingsInput & { sendTo?: string }) {
    const existing = await this.prisma.emailSettings.findUnique({ where: { userId } });
    const hasInput = Boolean(input.provider || input.host || input.username || input.password || input.fromEmail);
    let cfg: SmtpConfig | null;

    if (hasInput) {
      const normalized = this.normalize(input, this.fallbackPassword(existing, input));
      if (normalized.password === 'keep') {
        normalized.password = existing ? readSmtpPassword(existing.passwordEnc) : '';
      }
      cfg = normalized;
    } else {
      cfg = await this.mail.configFor(userId);
    }
    if (!cfg) throw new BadRequestException('Enter Resend or SMTP details first');

    if (cfg.provider === 'resend') {
      return this.testResend(userId, cfg, input.sendTo, Boolean(existing && !hasInput));
    }
    return this.testSmtp(userId, cfg, input.sendTo, Boolean(existing && !hasInput));
  }

  async deleteEmail(userId: number) {
    await this.prisma.emailSettings.deleteMany({ where: { userId } });
    return { configured: false, hasPassword: false, password: '', provider: 'resend' as const };
  }

  private async testResend(userId: number, cfg: SmtpConfig, sendTo: string | undefined, markVerified: boolean) {
    try {
      await this.mail.verifyResend(cfg.password);
    } catch (err) {
      return { ok: false, stage: 'connect', error: this.explain(err) };
    }

    const to = sendTo?.trim() || cfg.fromEmail || '';
    if (!to) return { ok: false, stage: 'send', error: 'Enter a test recipient.' };

    const sendPayload = { to, subject: 'Outreach Desk — Resend test' };
    const sendStarted = Date.now();
    try {
      await this.sendResendTest(cfg, to);
      logApiCall({
        provider: 'MAIL',
        operation: 'resendTestSend',
        requestPayload: sendPayload,
        durationMs: Date.now() - sendStarted,
      });
    } catch (err) {
      logApiCall({
        provider: 'MAIL',
        operation: 'resendTestSend',
        requestPayload: sendPayload,
        error: err,
        durationMs: Date.now() - sendStarted,
      });
      return { ok: false, stage: 'send', error: this.explain(err) };
    }

    if (markVerified) {
      await this.prisma.emailSettings.update({ where: { userId }, data: { verifiedAt: new Date() } });
    }
    return { ok: true, sentTo: to };
  }

  private async sendResendTest(cfg: SmtpConfig, to: string) {
    const fromEmail = cfg.fromEmail?.trim();
    if (!fromEmail) throw new BadRequestException('From email is required for Resend.');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.password}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.mail.fromHeader(cfg),
        to: [to],
        subject: 'Outreach Desk — Resend test',
        text: 'Your email settings work. Outreach Desk can now send cold emails through Resend.',
        reply_to: cfg.replyTo || undefined,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
    if (!res.ok || !body.id) {
      const error = new Error(body.message || `Resend request failed (${res.status})`) as Error & {
        statusCode?: number;
        code?: string;
      };
      error.statusCode = res.status;
      error.code = body.name || `RESEND_${res.status}`;
      throw error;
    }
  }

  private async testSmtp(userId: number, cfg: SmtpConfig, sendTo: string | undefined, markVerified: boolean) {
    const transport = this.mail.transport(cfg);
    const connectPayload = { host: cfg.host, port: cfg.port, username: cfg.username };
    const connectStarted = Date.now();
    try {
      await transport.verify();
      logApiCall({
        provider: 'MAIL',
        operation: 'smtpVerify',
        requestPayload: connectPayload,
        durationMs: Date.now() - connectStarted,
      });
    } catch (err) {
      logApiCall({
        provider: 'MAIL',
        operation: 'smtpVerify',
        requestPayload: connectPayload,
        error: err,
        durationMs: Date.now() - connectStarted,
      });
      return { ok: false, stage: 'connect', error: this.explain(err) };
    }

    const to = sendTo?.trim() || cfg.fromEmail || cfg.username;
    const sendPayload = { to, subject: 'Outreach Desk — SMTP test' };
    const sendStarted = Date.now();
    try {
      await transport.sendMail({
        from: this.mail.fromAddress(cfg),
        to,
        subject: 'Outreach Desk — SMTP test',
        text: 'Your email settings work. Outreach Desk can now send cold emails from this account.',
      });
      logApiCall({
        provider: 'MAIL',
        operation: 'smtpTestSend',
        requestPayload: sendPayload,
        durationMs: Date.now() - sendStarted,
      });
    } catch (err) {
      logApiCall({
        provider: 'MAIL',
        operation: 'smtpTestSend',
        requestPayload: sendPayload,
        error: err,
        durationMs: Date.now() - sendStarted,
      });
      return { ok: false, stage: 'send', error: this.explain(err) };
    }

    if (markVerified) {
      await this.prisma.emailSettings.update({ where: { userId }, data: { verifiedAt: new Date() } });
    }
    return { ok: true, sentTo: to };
  }

  private fallbackPassword(
    existing: { host: string; username: string; passwordEnc: string } | null,
    input: EmailSettingsInput,
  ): 'keep' | null {
    if (!existing || !readSmtpPassword(existing.passwordEnc)) return null;
    const existingResend = isResendSettings(existing.host, existing.username);
    const incomingResend =
      input.provider === 'resend' || isResendSettings(input.host, input.username) || input.host === RESEND_HOST;
    return existingResend === incomingResend ? 'keep' : null;
  }

  private normalize(input: EmailSettingsInput, fallbackPassword: 'keep' | null) {
    const resend =
      input.provider === 'resend' || isResendSettings(input.host, input.username) || input.host === RESEND_HOST;

    if (resend) {
      const password = input.password ? input.password.trim() : fallbackPassword;
      if (!password) throw new BadRequestException('Resend API key is required');
      const fromEmail = input.fromEmail?.trim() || null;
      const replyTo = input.replyTo?.trim() || null;
      if (!fromEmail) throw new BadRequestException('From email is required for Resend');
      if (!EMAIL_RE.test(fromEmail)) throw new BadRequestException('From email is not valid');
      if (replyTo && !EMAIL_RE.test(replyTo)) throw new BadRequestException('Reply-to email is not valid');
      return {
        provider: 'resend' as const,
        host: RESEND_HOST,
        port: 443,
        secure: true,
        username: RESEND_USERNAME,
        password,
        fromName: input.fromName?.trim() || null,
        fromEmail,
        replyTo,
      };
    }

    const host = input.host?.trim();
    const username = input.username?.trim();
    const port = Number(input.port || 587);
    if (!host) throw new BadRequestException('SMTP host is required');
    if (!username) throw new BadRequestException('Username is required');
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new BadRequestException('Port must be between 1 and 65535');
    }
    const password = input.password ? input.password : fallbackPassword;
    if (!password) throw new BadRequestException('Password is required');

    const fromEmail = input.fromEmail?.trim() || null;
    const replyTo = input.replyTo?.trim() || null;
    if (fromEmail && !EMAIL_RE.test(fromEmail)) throw new BadRequestException('From email is not valid');
    if (replyTo && !EMAIL_RE.test(replyTo)) throw new BadRequestException('Reply-to email is not valid');

    return {
      provider: 'smtp' as const,
      host,
      port,
      secure: input.secure ?? port === 465,
      username,
      password,
      fromName: input.fromName?.trim() || null,
      fromEmail,
      replyTo,
    };
  }

  private explain(err: unknown) {
    const e = err as { code?: string; responseCode?: number; statusCode?: number; message?: string };
    if (e.statusCode === 401 || e.code === 'RESEND_401') {
      return 'Resend rejected the API key. Create a new key in the Resend dashboard.';
    }
    if (e.statusCode === 403) {
      return e.message || 'Resend refused this send. Verify your domain and use a From address on that domain.';
    }
    if (e.code === 'EAUTH' || e.responseCode === 535) {
      return 'Authentication failed. Check the username and password (Gmail needs an App Password).';
    }
    if (e.code === 'ETIMEDOUT' || e.code === 'ECONNECTION' || e.code === 'ESOCKET') {
      return 'Could not reach the SMTP server. Check host, port and the SSL/TLS setting. Render Free blocks SMTP, so use Resend there.';
    }
    if (e.code === 'EDNS' || e.code === 'ENOTFOUND') return 'SMTP host not found.';
    return e.message || 'Unknown mail error';
  }
}
