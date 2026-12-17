import { HttpException, Logger } from '@nestjs/common';
import { closedSmtpUrl, type FakeSmtp, startRejectingSmtp } from '../../test/fake-smtp.js';
import { createMailer, DevOutboxMailer, mailFailureLog, SmtpMailer } from './mailer.js';

const mail = { to: 'secret.person@example.test', code: '482913', expiresInMinutes: 10 };
const forbidden = ['secret.person', 'example.test', '482913', '로그인 코드', 'user unknown'];

/** Everything written through Nest's logger while `run` executes. */
async function captureLogs(run: () => Promise<unknown>): Promise<string> {
  const lines: string[] = [];
  const spies = (['log', 'error', 'warn', 'debug', 'verbose', 'fatal'] as const).flatMap(
    (level) => [
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      }),
      vi.spyOn(Logger, level).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(' '));
      }),
    ],
  );
  try {
    await run().catch(() => {});
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return lines.join('\n');
}

describe('SmtpMailer failures', () => {
  let smtp: FakeSmtp;

  beforeAll(async () => {
    smtp = await startRejectingSmtp();
  });

  afterAll(async () => {
    await smtp.close();
  });

  it('logs only allowlisted fields when the server rejects the recipient', async () => {
    const mailer = new SmtpMailer(smtp.url, 'dadeul <no-reply@localhost>');
    let thrown: unknown;
    const logs = await captureLogs(() => mailer.sendMigrationCode(mail).catch((e) => (thrown = e)));

    expect(JSON.parse(logs)).toEqual({
      event: 'mail.send_failed',
      code: 'EENVELOPE',
      responseCode: 550,
      command: 'RCPT TO',
    });
    for (const value of forbidden) expect(logs).not.toContain(value);

    // Same response as an unhandled error, without Nest's raw error dump.
    expect(thrown).toBeInstanceOf(HttpException);
    expect((thrown as HttpException).getStatus()).toBe(500);
    expect((thrown as HttpException).getResponse()).toEqual({
      statusCode: 500,
      message: 'Internal server error',
    });
    expect(JSON.stringify((thrown as HttpException).getResponse())).not.toContain('example.test');
  });

  it('logs only allowlisted fields when the server is unreachable', async () => {
    const mailer = new SmtpMailer(await closedSmtpUrl(), 'dadeul <no-reply@localhost>');
    const logs = await captureLogs(() => mailer.sendMigrationCode(mail));
    expect(JSON.parse(logs)).toEqual({
      event: 'mail.send_failed',
      code: 'ESOCKET',
      command: 'CONN',
    });
    for (const value of forbidden) expect(logs).not.toContain(value);
  });
});

describe('mailFailureLog', () => {
  it('drops fields that are not allowlisted or do not match their format', () => {
    const entry = JSON.parse(
      mailFailureLog({
        code: 'to secret.person@example.test',
        responseCode: '550',
        command: 'RCPT TO:<secret.person@example.test>',
        response: '550 <secret.person@example.test>',
        message: 'token abc',
        rejected: ['secret.person@example.test'],
      }),
    );
    expect(entry).toEqual({ event: 'mail.send_failed' });
  });

  it('handles values that are not error objects', () => {
    expect(JSON.parse(mailFailureLog('secret.person@example.test'))).toEqual({
      event: 'mail.send_failed',
    });
    expect(JSON.parse(mailFailureLog(undefined))).toEqual({ event: 'mail.send_failed' });
  });
});

describe('createMailer in development', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('warns about the dev outbox once, without any address or code', async () => {
    vi.stubEnv('SMTP_URL', '');
    vi.stubEnv('DEV_AUTH', '1');
    vi.stubEnv('NODE_ENV', 'development');
    let mailer: unknown;
    const logs = await captureLogs(async () => {
      mailer = createMailer();
      await (mailer as DevOutboxMailer).sendMigrationCode(mail);
      (mailer as DevOutboxMailer).latestCode(mail.to);
    });
    expect(mailer).toBeInstanceOf(DevOutboxMailer);
    expect(logs).toBe('DEV_AUTH=1: migration codes go to the in-memory dev outbox');
    for (const value of forbidden) expect(logs).not.toContain(value);
  });

  it('does not use the dev outbox in production', () => {
    vi.stubEnv('SMTP_URL', '');
    vi.stubEnv('DEV_AUTH', '1');
    vi.stubEnv('NODE_ENV', 'production');
    expect(createMailer()).not.toBeInstanceOf(DevOutboxMailer);
  });
});
