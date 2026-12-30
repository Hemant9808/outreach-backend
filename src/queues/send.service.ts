import { Injectable } from '@nestjs/common';
import { nextRecurrenceAt } from '../common/utils/datetime';
import { ContactsService } from '../contacts/contacts.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { serializeErrorForLog } from '../utils/httpError';
import { LogCategory, logger } from '../utils/logger';
import { runWithRequestContext } from '../utils/requestContext';

@Injectable()
export class SendService {
  private readonly inFlight = new Set<number>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly contacts: ContactsService,
  ) {}

  async processSend(scheduleId: number, force = false) {
    if (this.inFlight.has(scheduleId)) return;
    this.inFlight.add(scheduleId);
    try {
      return await runWithRequestContext(
        {
          callId: `send-${scheduleId}`,
          inboundMethod: 'JOB',
          inboundPath: 'queue:send',
          inboundRequestLogRef: `send-${scheduleId}-${Date.now()}`,
        },
        () => this.processJob(scheduleId, force),
      );
    } finally {
      this.inFlight.delete(scheduleId);
    }
  }

  private async processJob(scheduleId: number, force: boolean) {
    const schedule = await this.prisma.schedule.findUnique({
      where: { id: scheduleId },
      include: {
        lead: {
          include: {
            campaign: { include: { user: true } },
          },
        },
      },
    });

    if (!schedule) return;
    if (!schedule.active && !force) return;

    const lead = schedule.lead;
    const blocked = await this.contacts.isBlocked(lead.contactId);
    if (!lead.hrEmail || !lead.subject || !lead.body || blocked) {
      await this.prisma.schedule.update({
        where: { id: schedule.id },
        data: { active: false },
      });
      return;
    }

    try {
      const result = await this.mail.sendColdEmail({
        userId: lead.campaign.userId,
        to: lead.hrEmail,
        subject: lead.subject,
        text: lead.body,
        resumeUrl: lead.campaign.user.resumeUrl,
        resumeFilename: lead.campaign.user.resumeFilename,
      });

      await this.prisma.sendLog.create({
        data: {
          leadId: lead.id,
          status: 'sent',
          providerId: result.id,
        },
      });

      const sendCount = schedule.sendCount + 1;
      const isRecurring = Boolean(schedule.intervalDays);
      const done = !isRecurring || sendCount >= schedule.maxSends;
      const stayPaused = !schedule.active && force;

      await this.prisma.schedule.update({
        where: { id: schedule.id },
        data: {
          sendCount,
          active: stayPaused ? false : !done,
          nextRunAt: done
            ? schedule.nextRunAt
            : nextRecurrenceAt(new Date(), schedule.intervalDays || 1),
        },
      });

      await this.prisma.lead.update({
        where: { id: lead.id },
        data: { status: done ? 'COMPLETED' : 'SENT' },
      });
      if (lead.contactId) {
        await this.contacts.markContacted(lead.contactId).catch((err) =>
          logger.warn(
            { category: LogCategory.CONTACT, data: serializeErrorForLog(err) },
            'Could not mark contact as contacted',
          ),
        );
      }
    } catch (error) {
      const sendError = serializeErrorForLog(error);
      logger.error(
        {
          category: LogCategory.LEAD,
          data: {
            leadId: lead.id,
            hrEmail: lead.hrEmail,
            ...sendError,
          },
          err: sendError,
        },
        `Mail send failed: ${sendError.message || 'unknown error'}`,
      );
      await this.prisma.sendLog.create({
        data: {
          leadId: lead.id,
          status: 'failed',
          error: error instanceof Error ? error.message : 'Send failed',
        },
      });
      await this.prisma.lead.update({
        where: { id: lead.id },
        data: { status: 'FAILED' },
      });
      throw error;
    }
  }
}
