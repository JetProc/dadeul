import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { INestApplication, Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import {
  AI_GUARD_PROVIDER,
  type AiGuardProvider,
  type GuardProviderCallOptions,
  type GuardrailRequest,
  type GuardrailResult,
  type ModerationResult,
} from '../src/ai-guard/ai-guard.types.js';
import { AppModule } from '../src/app.module.js';
import { randomSecret, sha256 } from '../src/auth/crypto.js';
import { DevOutboxMailer, MAILER, type Mailer } from '../src/auth/mailer.js';
import { SessionService } from '../src/auth/session.service.js';
import { CLOCK, type Clock } from '../src/common/clock.js';
import { configureHttp } from '../src/http-setup.js';
import { CIMD_FETCHER_OPTIONS, type CimdFetcherOptions } from '../src/oauth/cimd-fetcher.js';
import { mcpResource } from '../src/oauth/oauth.config.js';
import { SUPPORTED_SCOPES } from '../src/oauth/scopes.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PROXY_MODEL, type ProxyModel } from '../src/proxy/proxy-model.js';

/** Deterministic test double for the guard provider (Moderation + Bedrock Guardrails). */
export class FakeGuardProvider implements AiGuardProvider {
  moderationCalls: string[] = [];
  guardrailCalls: GuardrailRequest[] = [];
  moderation: (input: string, options?: GuardProviderCallOptions) => Promise<ModerationResult> =
    async () => ({
      flagged: false,
      categories: {},
      categoryScores: {},
      maxScore: 0,
      maxCategory: null,
    });
  guardrailResult: (
    input: GuardrailRequest,
    options?: GuardProviderCallOptions,
  ) => Promise<GuardrailResult> = async () => ({ verdict: 'allow', code: 'clean' });
  async moderate(input: string, options?: GuardProviderCallOptions): Promise<ModerationResult> {
    this.moderationCalls.push(input);
    return this.moderation(input, options);
  }
  async guardrail(
    input: GuardrailRequest,
    options?: GuardProviderCallOptions,
  ): Promise<GuardrailResult> {
    this.guardrailCalls.push(input);
    return this.guardrailResult(input, options);
  }
  reset(): void {
    this.moderationCalls = [];
    this.guardrailCalls = [];
  }
}

/**
 * Provider allow list for tests (spec 022 FR-002): the default Claude rule, the fixture clients'
 * names as Claude, and a fictional ChatGPT client for the cross-provider scenarios.
 */
export const TEST_AGENT_PROVIDERS = {
  claude: {
    client_id_hosts: ['claude.ai', 'claude.com'],
    redirect_hosts: ['claude.ai', 'claude.com'],
    client_name_prefixes: ['Claude', 'Duet', '시험 에이전트', 'CIMD 에이전트'],
  },
  chatgpt: { client_name_prefixes: ['ChatGPT'] },
};
process.env.AGENT_PROVIDERS = JSON.stringify(TEST_AGENT_PROVIDERS);

/** True when a database is available; database-backed e2e specs are skipped otherwise. */
export const hasDatabase = Boolean(process.env.DATABASE_URL);

export interface TestApp {
  app: INestApplication;
  url: string;
  outbox: DevOutboxMailer;
}

/**
 * Boot the whole app on a random port, with sign-in codes going to an in-memory outbox unless
 * another mailer is given.
 */
export async function createTestApp(
  mailer?: Mailer,
  options: {
    clock?: Clock;
    cimd?: CimdFetcherOptions;
    proxyModel?: ProxyModel | null;
    guardProvider?: AiGuardProvider | null;
    guard?: AiGuardProvider | null;
    guardBudgetKey?: string;
    extraModules?: Type<unknown>[];
  } = {},
): Promise<TestApp> {
  const outbox = new DevOutboxMailer();
  const previousBudgetKey = process.env.AI_GUARD_BUDGET_KEY;
  const isolatedBudgetKey =
    options.guardBudgetKey ??
    (previousBudgetKey ? undefined : `test-app-${randomBytes(8).toString('hex')}`);
  if (options.guardBudgetKey) process.env.AI_GUARD_BUDGET_KEY = options.guardBudgetKey;
  else if (isolatedBudgetKey) process.env.AI_GUARD_BUDGET_KEY = isolatedBudgetKey;
  let builder = Test.createTestingModule({ imports: [AppModule, ...(options.extraModules ?? [])] })
    .overrideProvider(MAILER)
    .useValue(mailer ?? outbox);
  if (options.clock) builder = builder.overrideProvider(CLOCK).useValue(options.clock);
  if (options.proxyModel !== undefined)
    builder = builder.overrideProvider(PROXY_MODEL).useValue(options.proxyModel);
  const guardOverride =
    options.guardProvider !== undefined
      ? options.guardProvider
      : options.guard !== undefined
        ? options.guard
        : new FakeGuardProvider();
  builder = builder.overrideProvider(AI_GUARD_PROVIDER).useValue(guardOverride);
  if (options.cimd) builder = builder.overrideProvider(CIMD_FETCHER_OPTIONS).useValue(options.cimd);
  const moduleRef = await builder.compile();
  if (options.guardBudgetKey !== undefined)
    process.env.AI_GUARD_BUDGET_KEY = previousBudgetKey ?? '';
  if (options.guardBudgetKey !== undefined && previousBudgetKey === undefined)
    delete process.env.AI_GUARD_BUDGET_KEY;
  else if (options.guardBudgetKey !== undefined)
    process.env.AI_GUARD_BUDGET_KEY = previousBudgetKey;
  else if (isolatedBudgetKey) {
    if (previousBudgetKey === undefined) delete process.env.AI_GUARD_BUDGET_KEY;
    else process.env.AI_GUARD_BUDGET_KEY = previousBudgetKey;
  }
  const app = moduleRef.createNestApplication();
  configureHttp(app);
  // Social login accepts plain http only for localhost.
  const url = (await listenOnLoopback(app)).replace('127.0.0.1', 'localhost');
  // Issuer and MCP resource follow the test server's address.
  process.env.PUBLIC_BASE_URL = url;
  return { app, url, outbox };
}

/**
 * Listen on a random port of 127.0.0.1, the address supertest connects to, and return the URL.
 * `listen(0)` binds every address, and macOS lets that share a port with another process already
 * listening on 127.0.0.1. Requests then reach that process and fail with its 404 or 405.
 */
export async function listenOnLoopback(app: INestApplication): Promise<string> {
  await app.listen(0, '127.0.0.1');
  return app.getUrl();
}

/** A clock tests can move forward. Starts at the real time. */
export class FakeClock implements Clock {
  private offsetMs = 0;
  now(): Date {
    return new Date(Date.now() + this.offsetMs);
  }
  advance(ms: number): void {
    this.offsetMs += ms;
  }
}

/** Two synthetic users, a room they share, and one room each that the other is not in. */
export async function twoUsersThreeRooms(t: TestApp) {
  const http = request(t.app.getHttpServer());
  const a = await signInConnected(t, uniqueEmail('owner-a'), '가나');
  const b = await signInConnected(t, uniqueEmail('owner-b'), '다라');
  const room = async (token: string, name: string): Promise<string> =>
    (await http.post('/rooms').set('Authorization', `Bearer ${token}`).send({ name }).expect(201))
      .body.id;
  const shared = await room(a.token, '공통 방');
  const detail = await http
    .get(`/rooms/${shared}`)
    .set('Authorization', `Bearer ${a.token}`)
    .expect(200);
  await http
    .post('/rooms/join')
    .set('Authorization', `Bearer ${b.token}`)
    .send({ invite_code: detail.body.invite_code })
    .expect(200);
  const onlyA = await room(a.token, 'A 단독 방');
  const onlyB = await room(b.token, 'B 단독 방');
  await bindRoomsForUser(t, a.userId, [shared, onlyA]);
  await bindRoomsForUser(t, b.userId, [shared, onlyB]);
  return { a, b, rooms: { shared, onlyA, onlyB } };
}

/** Host name the CIMD fixture answers to; tests resolve it to loopback. */
export const CIMD_HOST = 'cimd.test';

export interface CimdRoute {
  status?: number;
  body: string;
  delayMs?: number;
}

export interface CimdFixture {
  /** Base URL, e.g. `https://cimd.test:12345`. */
  base: string;
  routes: Map<string, CimdRoute>;
  /** Fetcher options that trust and reach this fixture (and nothing else private). */
  options: CimdFetcherOptions;
  close(): Promise<void>;
}

/**
 * A local HTTPS server serving client ID metadata documents, with a throwaway self-signed
 * certificate for `cimd.test` made by the `openssl` command.
 */
export async function startCimdFixture(): Promise<CimdFixture> {
  const dir = mkdtempSync(join(tmpdir(), 'dadeul-cimd-'));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      `/CN=${CIMD_HOST}`,
      '-addext',
      `subjectAltName=DNS:${CIMD_HOST}`,
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  );
  const tls = { key: readFileSync(key, 'utf8'), cert: readFileSync(cert, 'utf8') };
  rmSync(dir, { recursive: true, force: true });

  const routes = new Map<string, CimdRoute>();
  const server: Server = createServer(tls, (req, res) => {
    const route = routes.get(req.url ?? '');
    const send = () => {
      if (!route) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(route.status ?? 200, { 'Content-Type': 'application/json' }).end(route.body);
    };
    if (route?.delayMs) setTimeout(send, route.delayMs);
    else send();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    base: `https://${CIMD_HOST}:${port}`,
    routes,
    options: {
      allowedPorts: [port],
      allowedAddresses: ['127.0.0.1'],
      ca: tls.cert,
      resolve: async (host) => {
        if (host === CIMD_HOST) return [{ address: '127.0.0.1', family: 4 }];
        throw new Error('unknown host');
      },
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** A PKCE verifier and its S256 challenge. */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

/** A fresh address per call, so specs can share one database. */
export function uniqueEmail(label = 'user'): string {
  return `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
}

/** Seed a legacy identity and session for tests outside the sign-in flow. */
export async function signIn(
  t: TestApp,
  email = uniqueEmail(),
  displayName?: string,
  options: { connected?: boolean; provider?: string } = {},
): Promise<{ token: string; userId: string; email: string }> {
  const prisma = t.app.get(PrismaService);
  const providerSubject = { provider: 'email', subject: email };
  const identity = await prisma.authIdentity.upsert({
    where: { provider_subject: providerSubject },
    create: { ...providerSubject, user: { create: { displayName: displayName ?? null } } },
    update: {},
  });
  if (displayName) {
    await prisma.user.update({ where: { id: identity.userId }, data: { displayName } });
  }
  if (options.connected === true) {
    const now = t.app.get(CLOCK).now();
    const access = randomSecret();
    const refresh = randomSecret();
    const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    const existing = await prisma.agentGrant.findUnique({ where: { userId: identity.userId } });
    if (!existing) {
      await prisma.agentGrant.create({
        data: {
          userId: identity.userId,
          provider: options.provider ?? 'claude',
          transport: 'pairing_code',
          providerVerified: false,
          scopes: [...SUPPORTED_SCOPES],
          pairingRefreshExpiresAt: expires,
          tokens: {
            createMany: {
              data: [
                {
                  tokenHash: sha256(access),
                  kind: 'access',
                  familyId: randomSecret(12),
                  resource: mcpResource(),
                  expiresAt: expires,
                },
                {
                  tokenHash: sha256(refresh),
                  kind: 'refresh',
                  familyId: randomSecret(12),
                  resource: mcpResource(),
                  expiresAt: expires,
                },
              ],
            },
          },
        },
      });
    }
  }
  const { token } = await t.app.get(SessionService).create(identity.userId);
  return { token, userId: identity.userId, email };
}

/** Explicitly seed an active personal AI connection for an existing user fixture. */
export async function seedActiveConnection(
  t: TestApp,
  userId: string,
  provider = 'claude',
): Promise<void> {
  const prisma = t.app.get(PrismaService);
  const existing = await prisma.agentGrant.findUnique({ where: { userId } });
  if (existing) return;
  const now = t.app.get(CLOCK).now();
  const access = randomSecret();
  const refresh = randomSecret();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  await prisma.agentGrant.create({
    data: {
      userId,
      provider,
      transport: 'pairing_code',
      providerVerified: false,
      scopes: [...SUPPORTED_SCOPES],
      pairingRefreshExpiresAt: expires,
      tokens: {
        createMany: {
          data: [
            {
              tokenHash: sha256(access),
              kind: 'access',
              familyId: randomSecret(12),
              resource: mcpResource(),
              expiresAt: expires,
            },
            {
              tokenHash: sha256(refresh),
              kind: 'refresh',
              familyId: randomSecret(12),
              resource: mcpResource(),
              expiresAt: expires,
            },
          ],
        },
      },
    },
  });
}

/** A signed-in fixture user with an active personal AI connection. */
export function signInConnected(
  t: TestApp,
  email = uniqueEmail(),
  displayName?: string,
  options: { provider?: string } = {},
): Promise<{ token: string; userId: string; email: string }> {
  return signIn(t, email, displayName, { connected: true, ...options });
}

/** Explicitly create room AI bindings for test fixtures (spec 046, T002). */
export async function bindRoomsForUser(
  t: TestApp,
  userId: string,
  roomIds: string[],
  grantId?: string,
): Promise<void> {
  const prisma = t.app.get(PrismaService);
  const grant =
    grantId !== undefined
      ? { id: grantId }
      : await prisma.agentGrant.findUnique({ where: { userId }, select: { id: true } });
  if (!grant) return;
  for (const roomId of roomIds) {
    await prisma.agentRoomBinding.upsert({
      where: { grantId_roomId: { grantId: grant.id, roomId } },
      create: { grantId: grant.id, userId, roomId },
      update: { revokedAt: null },
    });
  }
}

/** The id of the user's current AI connection. */
export async function grantIdOf(t: TestApp, userId: string): Promise<string> {
  const where = { userId };
  return (await t.app.get(PrismaService).agentGrant.findUniqueOrThrow({ where })).id;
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

/** Connect and wait until the server has joined the socket to all of the user's rooms. */
export function connectChat(url: string, token: string): Promise<Socket> {
  const socket = io(url, { transports: ['websocket'], auth: { token }, reconnection: false });
  return new Promise((resolve, reject) => {
    socket.once('ready', () => resolve(socket));
    socket.once('connect_error', (error) => {
      socket.close();
      reject(error);
    });
  });
}

/** Emit with an acknowledgement and resolve with the ack payload. */
export function emitAck<T>(socket: Socket, event: string, payload: unknown): Promise<T> {
  return socket.timeout(5000).emitWithAck(event, payload) as Promise<T>;
}

/** Resolve with the next `event` payload, or reject after `ms`. */
export function nextEvent<T>(socket: Socket, event: string, ms = 2000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no ${event} within ${ms}ms`)), ms);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

/** Collect every `event` payload while the returned array is alive. */
export function collect<T>(socket: Socket, event: string): T[] {
  const received: T[] = [];
  socket.on(event, (payload: T) => received.push(payload));
  return received;
}

export const TEST_REDIRECT_URI = 'http://127.0.0.1:33418/callback';

/** Register an agent by dynamic registration and return its client id. */
export async function registerAgent(
  t: TestApp,
  redirectUris: string[] = [TEST_REDIRECT_URI],
  name = '시험 에이전트',
): Promise<string> {
  const res = await request(t.app.getHttpServer())
    .post('/oauth/register')
    .send({ client_name: name, redirect_uris: redirectUris, token_endpoint_auth_method: 'none' })
    .expect(201);
  return res.body.client_id;
}

export function authorizeQuery(
  t: TestApp,
  clientId: string,
  challenge: string,
  extra: Record<string, string> = {},
): string {
  return new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: TEST_REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: `${t.url}/mcp`,
    state: 'st-1',
    ...extra,
  }).toString();
}

/** The consent decision as the web page sends it; returns the URL the browser goes to. */
export async function decide(
  t: TestApp,
  sessionToken: string,
  query: string,
  approve: boolean,
): Promise<URL> {
  const res = await request(t.app.getHttpServer())
    .post('/oauth/authorize/decision')
    .set('Authorization', `Bearer ${sessionToken}`)
    .send({ request: query, approve })
    .expect(200);
  return new URL(res.body.redirect_to);
}

export interface AgentTokens {
  clientId: string;
  access: string;
  refresh: string;
}

/** Full connection: register, approve, exchange the code. */
export async function connectAgent(
  t: TestApp,
  sessionToken: string,
  options: { clientId?: string; scope?: string; bindRooms?: string[] | 'all' | 'none' } = {},
): Promise<AgentTokens> {
  const clientId = options.clientId ?? (await registerAgent(t));
  const { verifier, challenge } = pkcePair();
  const query = authorizeQuery(
    t,
    clientId,
    challenge,
    options.scope ? { scope: options.scope } : {},
  );
  const back = await decide(t, sessionToken, query, true);
  const code = back.searchParams.get('code');
  if (!code) throw new Error('no code');
  const res = await request(t.app.getHttpServer())
    .post('/oauth/token')
    .type('form')
    .send({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: TEST_REDIRECT_URI,
      resource: `${t.url}/mcp`,
      client_id: clientId,
    })
    .expect(200);
  const tokens = {
    clientId,
    access: res.body.access_token,
    refresh: res.body.refresh_token,
  };
  if (options.bindRooms === 'all' || Array.isArray(options.bindRooms)) {
    const prisma = t.app.get(PrismaService);
    const session = await prisma.session.findUnique({
      where: { tokenHash: sha256(sessionToken) },
      select: { userId: true },
    });
    if (session) {
      const grant = await prisma.agentGrant.findUnique({
        where: { userId: session.userId },
        select: { id: true },
      });
      const roomIds =
        options.bindRooms === 'all'
          ? (
              await prisma.roomMember.findMany({
                where: { userId: session.userId },
                select: { roomId: true },
              })
            ).map((row) => row.roomId)
          : (options.bindRooms ?? []);
      if (grant) await bindRoomsForUser(t, session.userId, roomIds, grant.id);
    }
  }
  return tokens;
}

/** Legacy test fixture: connect and explicitly allow the rooms the user is already in. */
export function connectAgentWithAccess(
  t: TestApp,
  sessionToken: string,
  options: { clientId?: string; scope?: string } = {},
): Promise<AgentTokens> {
  return connectAgent(t, sessionToken, { ...options, bindRooms: 'all' });
}

/** The JSON-RPC message in an MCP response, whether sent as JSON or as one SSE event. */
export function rpcResult(res: { text: string; headers: Record<string, string> }): {
  // biome-ignore lint/suspicious/noExplicitAny: test helper over arbitrary JSON-RPC results
  result?: any;
  error?: { code: number; message: string };
} {
  if (!String(res.headers['content-type']).startsWith('text/event-stream'))
    return JSON.parse(res.text);
  const data = res.text
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .join('');
  return JSON.parse(data);
}
