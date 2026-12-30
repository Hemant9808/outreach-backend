import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { CampaignsModule } from './campaigns/campaigns.module';
import { CloudinaryModule } from './cloudinary/cloudinary.module';
import { ContactsModule } from './contacts/contacts.module';
import { LeadsModule } from './leads/leads.module';
import { LogsModule } from './logs/logs.module';
import { McpModule } from './mcp/mcp.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProfileModule } from './profile/profile.module';
import { QueuesModule } from './queues/queues.module';
import { SettingsModule } from './settings/settings.module';
import { UserModule } from './user/user.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    UserModule,
    CloudinaryModule,
    ProfileModule,
    CampaignsModule,
    ContactsModule,
    LeadsModule,
    QueuesModule,
    McpModule,
    SettingsModule,
    LogsModule,
  ],
})
export class AppModule {}
