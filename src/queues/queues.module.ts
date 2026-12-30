import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module';
import { GeminiModule } from '../gemini/gemini.module';
import { MailModule } from '../mail/mail.module';
import { ExtractService } from './extract.service';
import { SchedulerService } from './scheduler.service';
import { SendService } from './send.service';

@Module({
  imports: [ContactsModule, GeminiModule, MailModule],
  providers: [ExtractService, SendService, SchedulerService],
  exports: [ExtractService, SendService],
})
export class QueuesModule {}
