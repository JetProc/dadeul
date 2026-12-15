import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { DevOutboxMailer, MAILER } from '../src/auth/mailer.js';

/** True when a database is available; database-backed e2e specs are skipped otherwise. */
export const hasDatabase = Boolean(process.env.DATABASE_URL);

export interface TestApp {
  app: INestApplication;
  url: string;
  outbox: DevOutboxMailer;
}

/** Boot the whole app on a random port, with sign-in codes going to an in-memory outbox. */
export async function createTestApp(): Promise<TestApp> {
  const outbox = new DevOutboxMailer();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MAILER)
    .useValue(outbox)
    .compile();
  const app = moduleRef.createNestApplication();
  await app.listen(0);
  return { app, url: await app.getUrl(), outbox };
}

/** A fresh address per call, so specs can share one database. */
export function uniqueEmail(label = 'user'): string {
  return `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
}

/** Sign in through the email code flow and return a bearer token. */
export async function signIn(
  t: TestApp,
  email = uniqueEmail(),
  displayName?: string,
): Promise<{ token: string; userId: string; email: string }> {
  const http = request(t.app.getHttpServer());
  await http.post('/auth/email/start').send({ email }).expect(204);
  const code = t.outbox.latestCode(email);
  const res = await http
    .post('/auth/email/verify')
    .send({ email, code, delivery: 'token' })
    .expect(200);
  const token: string = res.body.token;
  if (displayName) {
    await http
      .patch('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ displayName })
      .expect(200);
  }
  return { token, userId: res.body.user.id, email };
}

/** Connect a socket.io client with a bearer token; resolves once connected. */
export function connectSocket(url: string, token?: string): Promise<Socket> {
  const socket = io(url, {
    transports: ['websocket'],
    auth: token ? { token } : {},
    reconnection: false,
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => {
      socket.close();
      reject(error);
    });
  });
}
