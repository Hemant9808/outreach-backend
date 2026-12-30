import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

const APP_LOGS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS \`app_logs\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`time\` DATETIME(3) NOT NULL,
  \`level\` INT NOT NULL,
  \`levelLabelName\` VARCHAR(16) NULL,
  \`category\` VARCHAR(64) NOT NULL,
  \`msg\` TEXT NOT NULL,
  \`callId\` VARCHAR(128) NULL,
  \`inboundMethod\` VARCHAR(16) NULL,
  \`inboundPath\` VARCHAR(512) NULL,
  \`inboundRequestLogRef\` VARCHAR(64) NULL,
  \`apiUserId\` VARCHAR(64) NULL,
  \`apiUserKind\` VARCHAR(32) NULL,
  \`operation\` VARCHAR(128) NULL,
  \`durationMs\` INT NULL,
  \`responseTime\` DOUBLE NULL,
  \`req\` JSON NULL,
  \`res\` JSON NULL,
  \`outboundRequest\` JSON NULL,
  \`outboundResponse\` JSON NULL,
  \`data\` JSON NULL,
  \`err\` JSON NULL,
  \`extras\` JSON NULL,
  PRIMARY KEY (\`id\`, \`time\`),
  INDEX \`app_logs_time_id_idx\` (\`time\`, \`id\`),
  INDEX \`app_logs_category_time_id_idx\` (\`category\`, \`time\`, \`id\`),
  INDEX \`app_logs_callId_time_idx\` (\`callId\`, \`time\`),
  INDEX \`app_logs_inboundRequestLogRef_category_time_idx\` (\`inboundRequestLogRef\`, \`category\`, \`time\`),
  INDEX \`app_logs_apiUserId_time_idx\` (\`apiUserId\`, \`time\`)
)
`;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  async onModuleInit() {
    await this.$connect();
    await this.$executeRawUnsafe(APP_LOGS_TABLE_SQL);
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
