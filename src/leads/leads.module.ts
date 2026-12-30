import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module';
import { QueuesModule } from '../queues/queues.module';
import { LeadsController } from './leads.controller';
import { LeadsService } from './leads.service';

@Module({
  imports: [QueuesModule, ContactsModule],
  controllers: [LeadsController],
  providers: [LeadsService],
  exports: [LeadsService],
})
export class LeadsModule {}
