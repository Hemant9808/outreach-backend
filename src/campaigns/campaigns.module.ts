import { Module } from '@nestjs/common';
import { LeadsModule } from '../leads/leads.module';
import { QueuesModule } from '../queues/queues.module';
import { CampaignsController } from './campaigns.controller';
import { CampaignsService } from './campaigns.service';

@Module({
  imports: [QueuesModule, LeadsModule],
  controllers: [CampaignsController],
  providers: [CampaignsService],
  exports: [CampaignsService],
})
export class CampaignsModule {}
