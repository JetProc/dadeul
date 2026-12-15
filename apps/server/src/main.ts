import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadDotEnv, webOrigins } from './env.js';

async function bootstrap() {
  loadDotEnv();
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin: webOrigins() });
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}

await bootstrap();
