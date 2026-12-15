import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// The Prisma CLI does not read .env by itself; use Node's built-in loader.
if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // `prisma generate` does not connect, so a placeholder is fine when DATABASE_URL is unset.
    url: process.env.DATABASE_URL ?? 'postgresql://localhost:5432/dadeul',
  },
});
