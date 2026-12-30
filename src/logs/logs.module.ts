import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { DuplicateRequestMiddleware } from '../middleware/duplicateRequest.middleware';
import { requestLoggerMiddleware } from '../middleware/requestLogger.middleware';
import { LogsController } from './logs.controller';
import { LogsService } from './logs.service';

@Module({
  controllers: [LogsController],
  providers: [LogsService, DuplicateRequestMiddleware],
})
export class LogsModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(DuplicateRequestMiddleware, requestLoggerMiddleware).forRoutes('*');
  }
}
