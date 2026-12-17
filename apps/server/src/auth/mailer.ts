import { HttpException, HttpStatus, Logger, ServiceUnavailableException } from '@nestjs/common';
import { createTransport } from 'nodemailer';

export const MAILER = Symbol('MAILER');

export interface MigrationCodeMail {
  to: string;
  code: string;
  expiresInMinutes: number;
}

/** Sends account migration emails. Swap the implementation through the `MAILER` provider. */
export interface Mailer {
  sendMigrationCode(mail: MigrationCodeMail): Promise<void>;
}

function migrationText({ code, expiresInMinutes }: MigrationCodeMail): string {
  return [
    `다들 계정 이전 코드: ${code}`,
    '',
    `${expiresInMinutes}분 안에 입력해 주세요. 직접 요청하지 않았다면 이 메일을 무시하세요.`,
    '',
    `Your dadeul account migration code is ${code}. It expires in ${expiresInMinutes} minutes.`,
  ].join('\n');
}

/** SMTP delivery through nodemailer. `SMTP_URL` e.g. `smtps://user:pass@smtp.example.com`. */
export class SmtpMailer implements Mailer {
  private readonly transport;
  private readonly logger = new Logger('Mailer');

  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    this.transport = createTransport(smtpUrl);
  }

  async sendMigrationCode(mail: MigrationCodeMail): Promise<void> {
    try {
      await this.transport.sendMail({
        from: this.from,
        to: mail.to,
        subject: '다들 계정 이전 코드',
        text: migrationText(mail),
      });
    } catch (error) {
      // Transport errors carry the recipient, the server reply and the message, so log only
      // allowlisted fields. An HttpException skips Nest's raw error dump and keeps the same
      // 500 response as an unhandled error.
      this.logger.error(mailFailureLog(error));
      throw new HttpException(
        { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Internal server error' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}

/**
 * One structured log line for a failed send, with only allowlisted fields: the transport error
 * code (e.g. `EENVELOPE`), the SMTP reply code and the SMTP command. Each value must match a
 * strict format, so addresses, codes, tokens and message text never reach the log.
 */
export function mailFailureLog(error: unknown): string {
  const e = (typeof error === 'object' && error !== null ? error : {}) as Record<string, unknown>;
  const pick = (value: unknown, format: RegExp): string | undefined =>
    typeof value === 'string' && format.test(value) ? value : undefined;
  return JSON.stringify({
    event: 'mail.send_failed',
    code: pick(e.code, /^[A-Z][A-Z_]{0,31}$/),
    responseCode:
      typeof e.responseCode === 'number' && Number.isInteger(e.responseCode)
        ? e.responseCode
        : undefined,
    command: pick(e.command, /^[A-Z]{2,8}( [A-Z]{2,4})?$/),
  });
}

/**
 * Development and tests only: keeps the latest code per address in memory instead of sending
 * email. The test harness can inspect messages through the injected mailer.
 */
export class DevOutboxMailer implements Mailer {
  private readonly latest = new Map<string, string>();

  async sendMigrationCode({ to, code }: MigrationCodeMail): Promise<void> {
    this.latest.set(to, code);
  }

  latestCode(to: string): string | undefined {
    return this.latest.get(to);
  }
}

/** Used when neither SMTP nor the dev outbox is configured. */
export class DisabledMailer implements Mailer {
  async sendMigrationCode(): Promise<void> {
    throw new ServiceUnavailableException('Email migration is not configured on this server');
  }
}

export function devAuthEnabled(): boolean {
  return process.env.DEV_AUTH === '1' && process.env.NODE_ENV !== 'production';
}

export function createMailer(): Mailer {
  const smtpUrl = process.env.SMTP_URL;
  if (smtpUrl)
    return new SmtpMailer(smtpUrl, process.env.MAIL_FROM ?? 'dadeul <no-reply@localhost>');
  if (devAuthEnabled()) {
    new Logger('Mailer').warn('DEV_AUTH=1: migration codes go to the in-memory dev outbox');
    return new DevOutboxMailer();
  }
  return new DisabledMailer();
}
