import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { config as loadEnv } from 'dotenv';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './filters/http-exception.filter';
import { serializeErrorForLog } from './utils/httpError';
import { LogCategory, logger } from './utils/logger';

loadEnv();

process.on('uncaughtException', (err) => {
  logger.error(
    {
      category: LogCategory.UNHANDLED_EXCEPTION,
      data: { name: err.name, message: err.message, stack: err.stack },
    },
    'Uncaught exception',
  );
});

process.on('unhandledRejection', (reason) => {
  const data =
    reason instanceof Error
      ? { name: reason.name, message: reason.message, stack: reason.stack }
      : { reason: typeof reason === 'string' ? reason : String(reason) };
  logger.error({ category: LogCategory.UNHANDLED_EXCEPTION, data }, 'Unhandled promise rejection');
});

async function bootstrap() {
  process.env.TZ = process.env.APP_TZ || 'Asia/Kolkata';

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn', 'log'],
  });
  app.useBodyParser('json', { limit: '40mb' });
  const allowedOrigins = [
    'http://localhost:5173',
    'https://outreach-frontend-lake.vercel.app',
    process.env.FRONTEND_URL,
  ].filter((origin, index, list): origin is string =>
    Boolean(origin) && list.indexOf(origin) === index,
  );
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  const port = Number(process.env.PORT) || 3000;
  await app.listen(port);
  logger.info({ category: LogCategory.GENERAL, data: { port } }, `API running on http://localhost:${port}`);
  logger.info({ category: LogCategory.GENERAL, data: { port } }, `MCP endpoint on http://localhost:${port}/mcp`);
}

bootstrap().catch((err) => {
  logger.error(
    { category: LogCategory.UNHANDLED_EXCEPTION, data: serializeErrorForLog(err) },
    'Failed to start API',
  );
  process.exit(1);
});
