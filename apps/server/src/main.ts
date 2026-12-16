import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadDotEnv, webOrigins } from './env.js';
import { configureHttp } from './http-setup.js';

async function bootstrap() {
  loadDotEnv();
  const app = await NestFactory.create(AppModule);
  // Credentials so the web app can send its HttpOnly session cookie.
  app.enableCors({ origin: webOrigins(), credentials: true });
  configureHttp(app);
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3000);
}

await bootstrap();
