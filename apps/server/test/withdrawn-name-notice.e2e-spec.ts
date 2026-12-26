import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { ChatMessage } from '@dadeul/room-protocol';
import request from 'supertest';
import { CardsService } from '../src/cards/cards.service.js';
import { MessagesService } from '../src/chat/messages.service.js';
import { RoomsService } from '../src/chat/rooms.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { PrivacySettingsService } from '../src/privacy/privacy-settings.service.js';
import type { ProxyModel } from '../src/proxy/proxy-model.js';
import { ProxyRuntime } from '../src/proxy/proxy-runtime.js';
import {
  bindRoomsForUser,
  connectAgent,
  connectChat,
  createTestApp,
  hasDatabase,
  nextEvent,
  registerAgent,
  rpcResult,
  signInConnected,
  type TestApp,
  uniqueEmail,
} from './helpers.js';

const UNKNOWN = '알 수 없음';
/** A proxy answer copied from another room is dropped, which posts the "checking" notice. */
const OTHER_ROOM_TEXT = '송년회는 십이월 이십사일 저녁 가상호프에서 합니다';
const cancelledNotice = (title: string) => `확정할 사람이 없어 약속 투표를 취소했어요: ${title}`;

/** Spec account-deletion-recovery, #335. All names and values are fictional. */
describe.skipIf(!hasDatabase)('withdrawn names in server notices (e2e, database)', () => {
  let t: TestApp;
  type U = Awaited<ReturnType<typeof signInConnected>>;
  const model: ProxyModel = { reply: async () => OTHER_ROOM_TEXT };
  const http = () => request(t.app.getHttpServer());
  const db = () => t.app.get(PrismaService);
  const auth = (u: U) => ({ Authorization: `Bearer ${u.token}` });

  beforeAll(async () => {
    process.env.AI_REQUEST_CREATE_ENABLED = '1';
    t = await createTestApp(undefined, { proxyModel: model });
  });
  afterAll(async () => {
    delete process.env.AI_REQUEST_CREATE_ENABLED;
    await t.app.close();
  });

  const person = (name: string) => signInConnected(t, uniqueEmail('wn'), name);
  async function room(owner: U, ...others: U[]) {
    const { id } = await db().room.create({
      data: {
        name: '시험 방',
        inviteCode: `w${randomBytes(8).toString('hex')}`,
        ownerId: owner.userId,
        members: { create: [owner, ...others].map((u) => ({ userId: u.userId })) },
      },
    });
    for (const u of [owner, ...others]) await bindRoomsForUser(t, u.userId, [id]);
    return id;
  }
  async function card(u: U, roomId: string, extra: Record<string, unknown> = {}) {
    const stored = await t.app.get(CardsService).update(u.userId, {
      room_id: roomId,
      card: {
        room_id: roomId,
        valid_until: new Date(Date.now() + 5 * 86_400_000).toISOString(),
        ...extra,
      },
    });
    expect(stored.ok).toBe(true);
  }
  async function say(from: U, roomId: string, text: string, to?: U) {
    const result = await t.app.get(MessagesService).post({
      roomId,
      userId: from.userId,
      authorKind: 'human',
      text,
      mentions: to ? [to.userId] : [],
    });
    if (result.status !== 'posted') throw new Error('not posted');
    if (to) await t.app.get(ProxyRuntime).onHumanMessage(result.message as ChatMessage);
  }
  async function poll(
    u: U,
    roomId: string,
    title: string,
    status: 'open' | 'voting' | 'confirmed',
  ) {
    const { id } = await db().schedulingRequest.create({
      data: {
        roomId,
        requesterId: u.userId,
        title,
        dateFrom: '2027-01-04',
        dateTo: '2027-01-05',
        durationMinutes: 60,
        timeZone: 'Asia/Seoul',
        status,
      },
    });
    return id;
  }
  async function delegate(u: U, roomId: string, requestId: string) {
    const now = new Date();
    const { id } = await db().voteDelegation.create({
      data: {
        roomId,
        ownerId: u.userId,
        requestId,
        sessionId: 'synthetic',
        candidateId: 'synthetic',
        membershipVersion: 0,
        cardVersion: now,
        createdAt: now,
        expiresAt: new Date(now.getTime() + 3_600_000),
      },
    });
    return id;
  }
  const withdraw = (u: U) => http().delete('/auth/me').set(auth(u)).expect(204);
  const history = async (u: U, roomId: string): Promise<ChatMessage[]> =>
    (await http().get(`/rooms/${roomId}/messages`).set(auth(u)).expect(200)).body.messages;
  const texts = async (u: U, roomId: string) => (await history(u, roomId)).map((m) => m.text);
  async function mcp(bearer: string, name: string, args: Record<string, unknown>) {
    const res = await http()
      .post('/mcp')
      .set({
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2025-11-25',
        Authorization: `Bearer ${bearer}`,
      })
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    const { result } = rpcResult(res);
    expect(result.isError, JSON.stringify(result)).toBeFalsy();
    return result.structuredContent;
  }

  it('replaces the name in all five notices, for people and for an AI reading the room', async () => {
    const stays = await person('시험가');
    const leaves = await person('시험다');
    const roomId = await room(stays, leaves);
    const clientId = await registerAgent(t);
    const leaverAgent = (await connectAgent(t, leaves.token, { clientId })).access;
    const readerAgent = (await connectAgent(t, stays.token, { clientId })).access;
    for (const u of [stays, leaves]) await bindRoomsForUser(t, u.userId, [roomId]);

    await say(stays, roomId, '토요일 돼?', leaves);
    const otherRoom = await room(leaves);
    await db().message.create({
      data: { roomId: otherRoom, authorKind: 'system', kind: 'system', text: OTHER_ROOM_TEXT },
    });
    await card(leaves, roomId);
    await say(stays, roomId, '저녁에 뭐 하고 싶어?', leaves);
    await card(leaves, roomId, { standing_rules: ['확정 전에 물어볼 것'] });
    await say(stays, roomId, '토요일로 확정할까?', leaves);
    await t.app
      .get(PrivacySettingsService)
      .change(leaves.userId, roomId, { scope: 'full_room', consent: true });
    await mcp(leaverAgent, 'request.create', {
      room_id: roomId,
      title: '시험다의 AI가 대신 약속 요청: 송년회',
      date_from: '2027-01-04',
      date_to: '2027-01-05',
      duration_minutes: 60,
      time_zone: 'Asia/Seoul',
      asked_by_user: true,
    });
    const notices = (name: string) => [
      `${name}의 AI가 아직 확인하지 않았어요`,
      `${name}의 AI가 확인 중이에요`,
      `${name}에게 직접 확인이 필요해요`,
      `${name} 님의 AI가 방 전체 대화를 읽도록 설정했어요.`,
      `${name}의 AI가 대신 약속 요청: 시험다의 AI가 대신 약속 요청: 송년회`,
    ];
    const before = await history(stays, roomId);
    expect(before.map((m) => m.text)).toEqual(expect.arrayContaining(notices('시험다')));

    await withdraw(leaves);
    const after = await history(stays, roomId);
    expect(after.map((m) => m.text)).toEqual(expect.arrayContaining(notices(UNKNOWN)));
    for (const text of notices('시험다')) expect(after.map((m) => m.text)).not.toContain(text);
    // The response shape is the same as before, without the stored subject.
    for (const m of before)
      expect(Object.keys(after.find((x) => x.id === m.id) ?? {})).toEqual(Object.keys(m));
    const read = JSON.stringify(await mcp(readerAgent, 'room.read', { room_id: roomId }));
    expect(read).toContain(`${UNKNOWN}의 AI가 아직 확인하지 않았어요`);
    expect(read).not.toContain('시험다의 AI가 아직');
    expect(read).not.toMatch(/subject/i);
  });

  it('keeps what people and AIs wrote, and the notice of a namesake', async () => {
    const stays = await person('시험가');
    const leaves = await person('시험라');
    const namesake = await person('시험라');
    const roomId = await room(stays, leaves, namesake);
    const notice = '시험라의 AI가 아직 확인하지 않았어요';
    await say(stays, roomId, notice);
    await say(leaves, roomId, '시험라의 AI가 대신 약속 요청: 등산');
    await db().message.create({
      data: { roomId, userId: leaves.userId, authorKind: 'agent', text: notice },
    });
    await say(stays, roomId, '돼?', namesake);
    const before = await texts(stays, roomId);
    expect(before.filter((text) => text === notice)).toHaveLength(3);
    await withdraw(leaves);
    expect(await texts(stays, roomId)).toEqual(before);
  });

  it('also replaces a name the person had changed before withdrawing', async () => {
    const stays = await person('시험가');
    const leaves = await person('예전이름');
    const roomId = await room(stays, leaves);
    await say(stays, roomId, '돼?', leaves);
    await db().user.update({ where: { id: leaves.userId }, data: { displayName: '새이름' } });
    await withdraw(leaves);
    expect(await texts(stays, roomId)).toEqual(['돼?', `${UNKNOWN}의 AI가 아직 확인하지 않았어요`]);
  });

  it('cancels the open polls of a withdrawn owner and tells the room once', async () => {
    const stays = await person('시험가');
    const leaves = await person('시험마');
    const roomId = await room(leaves, stays);
    const voting = await poll(leaves, roomId, '송년회', 'voting');
    const open = await poll(leaves, roomId, '등산', 'open');
    const confirmed = await poll(leaves, roomId, '영화', 'confirmed');
    const other = await poll(stays, roomId, '산책', 'voting');
    const delegation = await delegate(stays, roomId, voting);
    const socket = await connectChat(t.url, stays.token);
    try {
      const [message, event] = await Promise.all([
        nextEvent(socket, 'message.new', 8000),
        nextEvent(socket, 'request.updated', 8000),
        withdraw(leaves),
      ]);
      expect(message).toMatchObject({ room_id: roomId, author_kind: 'system', kind: 'system' });
      expect(event).toMatchObject({ room_id: roomId, status: 'cancelled' });
    } finally {
      socket.close();
    }
    const rows = await db().schedulingRequest.findMany({ where: { roomId } });
    const status = Object.fromEntries(rows.map((r) => [r.id, r.status]));
    expect(status).toEqual({
      [voting]: 'cancelled',
      [open]: 'cancelled',
      [confirmed]: 'confirmed',
      [other]: 'voting',
    });
    const closedAt = rows.find((r) => r.id === voting)?.closedAt?.getTime() ?? 0;
    expect(Math.abs(Date.now() - closedAt)).toBeLessThan(60_000);
    const messages = await history(stays, roomId);
    expect(messages.map((m) => m.text).sort()).toEqual(
      [cancelledNotice('등산'), cancelledNotice('송년회')].sort(),
    );
    for (const m of messages)
      expect(Math.abs(Date.now() - Date.parse(m.created_at))).toBeLessThan(60_000);
    const view = await http().get(`/requests/${voting}`).set(auth(stays)).expect(200);
    expect(view.body).toMatchObject({ status: 'cancelled', can_confirm: false, can_cancel: false });
    // As with a manual cancel, a vote delegation ends and its owner can see that.
    expect(await db().voteDelegation.count({ where: { requestId: voting } })).toBe(0);
    const audit = await http().get(`/audit/rooms/${roomId}/entries`).set(auth(stays)).expect(200);
    expect(audit.body).toMatchObject([{ kind: 'delegation_vote', delegation_id: delegation }]);
  });

  it('keeps a poll the room owner can still confirm', async () => {
    const owner = await person('시험가');
    const leaves = await person('시험바');
    const roomId = await room(owner, leaves);
    const id = await poll(leaves, roomId, '송년회', 'voting');
    const { id: candidate } = await db().requestCandidate.create({
      data: {
        requestId: id,
        rank: 0,
        start: '2027-01-04T10:00+09:00',
        end: '2027-01-04T11:00+09:00',
      },
    });
    await withdraw(leaves);
    expect(await texts(owner, roomId)).toEqual([]);
    const view = await http().get(`/requests/${id}`).set(auth(owner)).expect(200);
    expect(view.body).toMatchObject({ status: 'voting', can_confirm: true, can_cancel: true });
    await http()
      .post(`/requests/${id}/confirm`)
      .set(auth(owner))
      .send({ candidate_id: candidate })
      .expect(200);
  });

  it('cancels it once the owner leaves without a successor or withdraws', async () => {
    const [stays, leaves, next] = [
      await person('시험가'),
      await person('시험사'),
      await person('시험아'),
    ];
    for (const how of ['leave', 'withdraw'] as const) {
      const owner = await person('시험자');
      const requester = how === 'leave' ? leaves : next;
      const roomId = await room(owner, stays, requester);
      const id = await poll(requester, roomId, '송년회', 'voting');
      await withdraw(requester);
      expect(await texts(stays, roomId)).toEqual([]);
      const socket = await connectChat(t.url, stays.token);
      try {
        const [event] = await Promise.all([
          nextEvent(socket, 'request.updated', 8000),
          how === 'leave' ? t.app.get(RoomsService).leave(owner.userId, roomId) : withdraw(owner),
        ]);
        expect(event).toMatchObject({ request_id: id, status: 'cancelled' });
      } finally {
        socket.close();
      }
      expect(await texts(stays, roomId)).toEqual([cancelledNotice('송년회')]);
    }
  });

  it('keeps it when the leaving owner names a successor', async () => {
    const [owner, stays, leaves] = [
      await person('시험가'),
      await person('시험차'),
      await person('시험카'),
    ];
    const roomId = await room(owner, stays, leaves);
    const id = await poll(leaves, roomId, '송년회', 'voting');
    await withdraw(leaves);
    await t.app.get(RoomsService).leave(owner.userId, roomId, stays.userId);
    const view = await http().get(`/requests/${id}`).set(auth(stays)).expect(200);
    expect(view.body).toMatchObject({ status: 'voting', can_confirm: true });
  });
});

const ROOT = join(import.meta.dirname, '../../..');
const MIGRATIONS = join(ROOT, 'apps/server/prisma/migrations');
const BACKUPS = join(ROOT, 'deploy/backups');
const psqlAvailable = spawnSync('psql', ['--version']).status === 0;

/** Stands in for `docker compose`: runs psql locally and migrates the restored database. */
const FAKE_DOCKER = `#!/usr/bin/env bash
set -euo pipefail
shift
case "$1" in
  stop|up) exit 0 ;;
  run)
    for arg in "$@"; do case "$arg" in RESTORE_DB=*) db=\${arg#RESTORE_DB=} ;; esac; done
    found=$(psql -X -At -d "$db" -c "SELECT count(*) FROM information_schema.columns WHERE table_name = 'messages' AND column_name = 'subject_user_id'")
    [[ $found == 1 ]] || psql -X -q -v ON_ERROR_STOP=1 -d "$db" -f "$TEST_NEW_MIGRATIONS"
    exit 0 ;;
esac
while [[ $1 != psql ]]; do shift; done
shift
args=()
while (( $# )); do
  case "$1" in
    -U) shift ;;
    -d) shift; [[ $1 == dadeul ]] && args+=(-d "$TEST_PRIMARY_DB") || args+=(-d "$1") ;;
    -c) shift; sql=\${1//DATABASE dadeul RENAME/DATABASE $TEST_PRIMARY_DB RENAME}
      sql=\${sql//TO dadeul;/TO $TEST_PRIMARY_DB;}
      args+=(-c "$(printf '%s' "$sql" | sed "s/'dadeul'/'$TEST_PRIMARY_DB'/g")") ;;
    *) args+=("$1") ;;
  esac
  shift
done
exec psql "\${args[@]}"
`;

describe.skipIf(!hasDatabase || !psqlAvailable)(
  'withdrawn names in stored notices and backups (e2e, database, fake docker)',
  () => {
    const names = readdirSync(MIGRATIONS)
      .filter((name) => /^\d/.test(name))
      .sort();
    const first = names.findIndex((name) => name.endsWith('_withdrawn_name_notices'));
    const sqlOf = (list: string[]) =>
      list.map((name) => readFileSync(join(MIGRATIONS, name, 'migration.sql'), 'utf8')).join('\n');
    const oldSchema = sqlOf(names.slice(0, first));
    const newMigrations = sqlOf(names.slice(first));

    let work: string;
    let primary: string;
    let env: NodeJS.ProcessEnv;
    const psql = (sql: string, database = primary) =>
      execFileSync('psql', ['-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', database], {
        env,
        input: sql,
        encoding: 'utf8',
      }).trim();
    const texts = () =>
      Object.fromEntries(
        psql("SELECT id || '|' || text FROM messages ORDER BY id")
          .split('\n')
          .map((line) => line.split('|') as [string, string]),
      );

    const statuses = () =>
      psql("SELECT id || '=' || status FROM scheduling_requests ORDER BY id").split('\n');

    beforeEach(() => {
      mkdirSync(BACKUPS, { recursive: true });
      work = mkdtempSync(join(BACKUPS, '.withdrawn-name-e2e-'));
      primary = `dadeul_test_${randomBytes(6).toString('hex')}`;
      const url = new URL(process.env.DATABASE_URL ?? '');
      mkdirSync(join(work, 'bin'));
      writeFileSync(join(work, 'bin/docker'), FAKE_DOCKER);
      writeFileSync(join(work, 'bin/flock'), '#!/usr/bin/env bash\nexit 0\n');
      for (const file of ['docker', 'flock']) chmodSync(join(work, 'bin', file), 0o755);
      writeFileSync(join(work, 'new.sql'), newMigrations);
      env = {
        ...process.env,
        PGHOST: url.hostname,
        PGPORT: url.port || '5432',
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
        // A database that is not in UTC must still store UTC times.
        PGTZ: 'Asia/Seoul',
        PATH: `${join(work, 'bin')}:${process.env.PATH ?? ''}`,
        TMPDIR: work,
        TEST_PRIMARY_DB: primary,
        TEST_NEW_MIGRATIONS: join(work, 'new.sql'),
      };
      psql(`CREATE DATABASE ${primary}`, 'postgres');
    });
    afterEach(() => {
      psql(`DROP DATABASE IF EXISTS ${primary} WITH (FORCE)`, 'postgres');
      rmSync(work, { recursive: true, force: true });
    });

    const DATA = `
INSERT INTO users (id, display_name) VALUES ('one', '하나'), ('two', '두리'),
  ('twin-a', '쌍둥이'), ('twin-b', '쌍둥이'), ('left', '나간이'), ('far', '먼이'),
  ('renamed', '새별');
INSERT INTO rooms (id, name, invite_code, owner_id) VALUES
  ('r', '시험 방', 'code-r', 'one'), ('q', '방장 없는 방', 'code-q', NULL);
INSERT INTO room_members (room_id, user_id) VALUES
  ('r', 'one'), ('r', 'two'), ('r', 'twin-a'), ('r', 'twin-b'),
  ('r', 'renamed'), ('q', 'one'), ('q', 'two');
INSERT INTO messages (id, room_id, user_id, author_kind, kind, text) VALUES
  ('left-human', 'r', 'left', 'human', 'chat', '두리의 AI가 확인 중이에요'),
  ('two-request', 'r', 'two', 'agent', 'request', '두리의 AI가 대신 약속 요청: 두리 생일'),
  ('gone-request', 'r', NULL, 'agent', 'request', '떠난이의 AI가 대신 약속 요청: 등산'),
  ('gone-human', 'r', NULL, 'human', 'chat', '떠난이의 AI가 확인 중이에요'),
  ('one-notice', 'r', NULL, 'system', 'system', '하나에게 직접 확인이 필요해요'),
  ('two-notice', 'r', NULL, 'system', 'system', '두리 님의 AI가 방 전체 대화를 읽도록 설정했어요.'),
  ('left-notice', 'r', NULL, 'system', 'system', '나간이의 AI가 확인 중이에요'),
  ('twin-notice', 'r', NULL, 'system', 'system', '쌍둥이의 AI가 아직 확인하지 않았어요'),
  ('far-notice', 'r', NULL, 'system', 'system', '먼이의 AI가 확인 중이에요'),
  ('plain-notice', 'r', NULL, 'system', 'system', '지금은 바로 답할 수 없어요.');
-- Withdrawn, renamed, or renamed long ago: the stored text alone cannot tell.
INSERT INTO messages (id, room_id, author_kind, kind, text) VALUES
  ('gone-notice', 'r', 'system', 'system', '떠난이의 AI가 확인 중이에요'),
  ('renamed-notice', 'r', 'system', 'system', '옛별의 AI가 아직 확인하지 않았어요'),
  ('unsure-notice', 'r', 'system', 'system', '모를이 님의 AI가 방 전체 대화를 읽도록 설정했어요.');
INSERT INTO scheduling_requests
  (id, room_id, requester_id, title, date_from, date_to, duration_minutes, time_zone, status)
VALUES
  ('gone-poll', 'q', 'deleted', '등산', '2027-01-04', '2027-01-05', 60, 'Asia/Seoul', 'voting'),
  ('two-poll', 'q', 'two', '두리 생일', '2027-01-04', '2027-01-05', 60, 'Asia/Seoul', 'open'),
  ('owned-gone', 'r', 'deleted', '산책', '2027-01-04', '2027-01-05', 60, 'Asia/Seoul', 'voting'),
  ('owned-two', 'r', 'two', '영화', '2027-01-04', '2027-01-05', 60, 'Asia/Seoul', 'voting');
`;
    const MIGRATED = {
      'left-human': '두리의 AI가 확인 중이에요',
      'two-request': '두리의 AI가 대신 약속 요청: 두리 생일',
      'gone-request': `${UNKNOWN}의 AI가 대신 약속 요청: 등산`,
      'gone-human': '떠난이의 AI가 확인 중이에요',
      'one-notice': '하나에게 직접 확인이 필요해요',
      'two-notice': '두리 님의 AI가 방 전체 대화를 읽도록 설정했어요.',
      'left-notice': '나간이의 AI가 확인 중이에요',
      'twin-notice': '쌍둥이의 AI가 아직 확인하지 않았어요',
      'far-notice': '먼이의 AI가 확인 중이에요',
      'gone-notice': '떠난이의 AI가 확인 중이에요',
      'renamed-notice': '옛별의 AI가 아직 확인하지 않았어요',
      'unsure-notice': '모를이 님의 AI가 방 전체 대화를 읽도록 설정했어요.',
      'plain-notice': '지금은 바로 답할 수 없어요.',
      'request-cancelled-gone-poll': cancelledNotice('등산'),
    };
    const TWO_WITHDRAWN = {
      ...MIGRATED,
      'two-request': `${UNKNOWN}의 AI가 대신 약속 요청: 두리 생일`,
      'two-notice': `${UNKNOWN} 님의 AI가 방 전체 대화를 읽도록 설정했어요.`,
      'request-cancelled-two-poll': cancelledNotice('두리 생일'),
    };

    it('changes stored notices only for a certain withdrawal, then follows later withdrawals', () => {
      psql(`${oldSchema}${DATA}`);
      psql(newMigrations);
      expect(texts()).toEqual(MIGRATED);
      expect(
        psql(
          "SELECT id || '=' || subject_user_id FROM messages WHERE subject_user_id IS NOT NULL ORDER BY id",
        ).split('\n'),
      ).toEqual(['left-notice=left', 'one-notice=one', 'two-notice=two']);
      psql("DELETE FROM users WHERE id = 'two'");
      expect(texts()).toEqual(TWO_WITHDRAWN);
      expect(
        psql(
          `SELECT count(*) FROM messages WHERE id LIKE 'request-cancelled-%'
             AND abs(extract(epoch FROM created_at - (now() AT TIME ZONE 'UTC'))) < 60`,
        ),
      ).toBe('2');
    });

    it('applies the same rules when a backup from before the withdrawal is restored', () => {
      psql(`${oldSchema}${DATA}`);
      psql(newMigrations);
      psql("DELETE FROM users WHERE id = 'two'");
      // Taken an hour ago, before the withdrawal and before these rules existed.
      const iso = `${new Date(Date.now() - 3_600_000).toISOString().slice(0, 19)}Z`;
      const backup = join(work, `dadeul-${iso.replace(/[-:]/g, '')}.sql.gz`);
      writeFileSync(backup, gzipSync(`-- dadeul-backup-created-at: ${iso}\n${oldSchema}${DATA}`));
      for (let run = 0; run < 2; run++) {
        const result = spawnSync('bash', [join(ROOT, 'deploy/restore.sh'), backup], {
          cwd: ROOT,
          env,
          encoding: 'utf8',
        });
        expect(result.status, result.stderr).toBe(0);
        expect(psql("SELECT count(*) FROM users WHERE id = 'two'")).toBe('0');
        expect(texts()).toEqual(TWO_WITHDRAWN);
        expect(statuses()).toEqual([
          'gone-poll=cancelled',
          'owned-gone=voting',
          'owned-two=voting',
          'two-poll=cancelled',
        ]);
      }
    });
  },
);
