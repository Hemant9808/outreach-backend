import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { LogCategory, logger } from '../utils/logger';
import { SendService } from './send.service';

@Injectable()
export class SchedulerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sends: SendService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async sendDue() {
    const due = await this.prisma.schedule.findMany({
      where: {
        active: true,
        nextRunAt: { lte: new Date() },
      },
      take: 50,
    });

    for (const schedule of due) {
      const farFuture = new Date(schedule.nextRunAt.getTime());
      farFuture.setMinutes(farFuture.getMinutes() + 50);

      await this.prisma.schedule.update({
        where: { id: schedule.id },
        data: { nextRunAt: farFuture },
      });

      try {
        await this.sends.processSend(schedule.id);
        logger.info(
          { category: LogCategory.LEAD, data: { scheduleId: schedule.id } },
          `Sent schedule ${schedule.id}`,
        );
      } catch {
        // Failure is already logged and stored on the lead.
      }
    }
  }
}
