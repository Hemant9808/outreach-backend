import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { readSmtpPassword } from '../common/utils/crypto';
import { PrismaService } from '../prisma/prisma.service';
import { logApiCall } from '../utils/apiLogger';

export const RESEND_HOST = 'api.resend.com';
export const RESEND_USERNAME = 'resend';

export type MailProvider = 'resend' | 'smtp';

export type SmtpConfig = {
  provider: MailProvider;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  fromName?: string | null;
  fromEmail?: string | null;
  replyTo?: string | null;
};

type ResendErrorBody = {
  statusCode?: number;
  name?: string;
  message?: string;
};

export function isResendSettings(host?: string | null, username?: string | null) {
  const h = (host || '').trim().toLowerCase();
  const u = (username || '').trim().toLowerCase();
  return h === RESEND_HOST || h === 'resend' || u === RESEND_USERNAME;
}

@Injectable()
export class MailService {
  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async configFor(userId: number): Promise<SmtpConfig | null> {
    const saved = await this.prisma.emailSettings.findUnique({ where: { userId } });
    if (saved && isResendSettings(saved.host, saved.username)) {
      return this.resendConfig({
        password: readSmtpPassword(saved.passwordEnc),
        fromName: saved.fromName,
        fromEmail: saved.fromEmail,
        replyTo: saved.replyTo,
      });
    }

    const envKey = this.config.get<string>('RESEND_API_KEY')?.trim();
    if (envKey) {
      return this.resendConfig({
        password: envKey,
        fromName: saved?.fromName,
        fromEmail: this.config.get<string>('RESEND_FROM') || saved?.fromEmail,
        replyTo: saved?.replyTo,
      });
    }

    if (saved) {
      return {
        provider: 'smtp',
        host: saved.host,
        port: saved.port,
        secure: saved.secure,
        username: saved.username,
        password: readSmtpPassword(saved.passwordEnc),
        fromName: saved.fromName,
        fromEmail: saved.fromEmail,
        replyTo: saved.replyTo,
      };
    }

    const host = this.config.get<string>('SMTP_HOST');
    const username = this.config.get<string>('SMTP_USER');
    if (!host || !username) return null;
    const port = Number(this.config.get('SMTP_PORT') || 587);
    return {
      provider: 'smtp',
      host,
      port,
      secure: port === 465,
      username,
      password: this.config.get<string>('SMTP_PASS') || '',
      fromEmail: this.config.get<string>('SMTP_FROM') || username,
    };
  }

  transport(cfg: SmtpConfig) {
    return nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: { user: cfg.username, pass: cfg.password },
      connectionTimeout: 15000,
    });
  }

  fromAddress(cfg: SmtpConfig) {
    const email = cfg.fromEmail || cfg.username;
    return cfg.fromName ? { name: cfg.fromName, address: email } : email;
  }

  fromHeader(cfg: SmtpConfig) {
    const email = cfg.fromEmail || cfg.username;
    return cfg.fromName ? `${cfg.fromName} <${email}>` : email;
  }

  async verifyResend(apiKey: string) {
    const startedAt = Date.now();
    const requestPayload = { url: 'https://api.resend.com/domains' };
    try {
      const res = await fetch('https://api.resend.com/domains', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      const body = (await res.json().catch(() => ({}))) as ResendErrorBody & { data?: unknown };
      if (res.status === 401) {
        const error = this.resendError(res.status, body);
        logApiCall({
          provider: 'MAIL',
          operation: 'resendVerify',
          requestPayload,
          responsePayload: body,
          error,
          durationMs: Date.now() - startedAt,
        });
        throw error;
      }
      if (!res.ok && res.status !== 403) {
        const error = this.resendError(res.status, body);
        logApiCall({
          provider: 'MAIL',
          operation: 'resendVerify',
          requestPayload,
          responsePayload: body,
          error,
          durationMs: Date.now() - startedAt,
        });
        throw error;
      }
      logApiCall({
        provider: 'MAIL',
        operation: 'resendVerify',
        requestPayload,
        responsePayload: { ok: true, domainCount: Array.isArray(body.data) ? body.data.length : undefined },
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      if ((error as { logged?: boolean }).logged) throw error;
      logApiCall({
        provider: 'MAIL',
        operation: 'resendVerify',
        requestPayload,
        error,
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }
  }

  async sendColdEmail(opts: {
    userId: number;
    to: string;
    subject: string;
    text: string;
    resumeUrl?: string | null;
    resumeFilename?: string | null;
  }) {
    const cfg = await this.configFor(opts.userId);
    if (!cfg) {
      throw new BadRequestException('Email sending is not configured. Add Resend or SMTP details in Settings → Email.');
    }

    if (cfg.provider === 'resend') {
      return this.sendViaResend(cfg, opts);
    }
    return this.sendViaSmtp(cfg, opts);
  }

  private resendConfig(opts: {
    password: string;
    fromName?: string | null;
    fromEmail?: string | null;
    replyTo?: string | null;
  }): SmtpConfig {
    return {
      provider: 'resend',
      host: RESEND_HOST,
      port: 443,
      secure: true,
      username: RESEND_USERNAME,
      password: opts.password,
      fromName: opts.fromName,
      fromEmail: opts.fromEmail,
      replyTo: opts.replyTo,
    };
  }

  private async sendViaSmtp(
    cfg: SmtpConfig,
    opts: {
      to: string;
      subject: string;
      text: string;
      resumeUrl?: string | null;
      resumeFilename?: string | null;
    },
  ) {
    const attachments: { filename: string; path: string }[] = [];
    if (opts.resumeUrl) {
      attachments.push({
        filename: opts.resumeFilename || 'Resume.pdf',
        path: opts.resumeUrl,
      });
    }

    const requestPayload = {
      host: cfg.host,
      port: cfg.port,
      to: opts.to,
      subject: opts.subject,
      from: this.fromAddress(cfg),
      replyTo: cfg.replyTo || undefined,
      attachmentCount: attachments.length,
    };

    const startedAt = Date.now();
    try {
      const info = await this.transport(cfg).sendMail({
        from: this.fromAddress(cfg),
        replyTo: cfg.replyTo || undefined,
        to: opts.to,
        subject: opts.subject,
        text: opts.text,
        attachments,
      });
      logApiCall({
        provider: 'MAIL',
        operation: 'sendColdEmail',
        requestPayload,
        durationMs: Date.now() - startedAt,
      });
      return { id: info.messageId };
    } catch (error) {
      logApiCall({
        provider: 'MAIL',
        operation: 'sendColdEmail',
        requestPayload,
        error,
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }
  }

  private async sendViaResend(
    cfg: SmtpConfig,
    opts: {
      to: string;
      subject: string;
      text: string;
      resumeUrl?: string | null;
      resumeFilename?: string | null;
    },
  ) {
    if (!cfg.password) throw new BadRequestException('Resend API key is missing. Add it in Settings → Email.');
    const fromEmail = cfg.fromEmail?.trim();
    if (!fromEmail) {
      throw new BadRequestException('From email is required for Resend. Use an address on a verified domain.');
    }

    const attachments = opts.resumeUrl
      ? [{ filename: opts.resumeFilename || 'Resume.pdf', path: opts.resumeUrl }]
      : undefined;

    const payload = {
      from: this.fromHeader(cfg),
      to: [opts.to],
      subject: opts.subject,
      text: opts.text,
      reply_to: cfg.replyTo || undefined,
      attachments,
    };

    const requestPayload = {
      provider: 'resend',
      to: opts.to,
      subject: opts.subject,
      from: payload.from,
      replyTo: payload.reply_to,
      attachmentCount: attachments?.length || 0,
    };

    const startedAt = Date.now();
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.password}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as ResendErrorBody & { id?: string };
      if (!res.ok || !body.id) {
        const error = this.resendError(res.status, body);
        logApiCall({
          provider: 'MAIL',
          operation: 'sendColdEmail',
          requestPayload,
          responsePayload: body,
          error,
          durationMs: Date.now() - startedAt,
        });
        throw error;
      }
      logApiCall({
        provider: 'MAIL',
        operation: 'sendColdEmail',
        requestPayload,
        responsePayload: { id: body.id },
        durationMs: Date.now() - startedAt,
      });
      return { id: body.id };
    } catch (error) {
      if ((error as { logged?: boolean }).logged) throw error;
      logApiCall({
        provider: 'MAIL',
        operation: 'sendColdEmail',
        requestPayload,
        error,
        durationMs: Date.now() - startedAt,
      });
      throw error;
    }
  }

  private resendError(status: number, body: ResendErrorBody) {
    const message =
      body.message ||
      (status === 401
        ? 'Resend rejected the API key.'
        : status === 403
          ? 'Resend refused this send. Verify the From domain in the Resend dashboard.'
          : `Resend request failed (${status})`);
    const error = new Error(message) as Error & { statusCode?: number; code?: string; logged?: boolean };
    error.statusCode = status;
    error.code = body.name || `RESEND_${status}`;
    error.logged = true;
    return error;
  }
}
