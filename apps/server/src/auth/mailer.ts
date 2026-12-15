import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { createTransport } from 'nodemailer';

export const MAILER = Symbol('MAILER');

export interface SignInCodeMail {
  to: string;
  code: string;
  expiresInMinutes: number;
}

/** Sends sign-in emails. Swap the implementation through the `MAILER` provider. */
export interface Mailer {
  sendSignInCode(mail: SignInCodeMail): Promise<void>;
}

function signInText({ code, expiresInMinutes }: SignInCodeMail): string {
  return [
    `다들 로그인 코드: ${code}`,
    '',
    `${expiresInMinutes}분 안에 입력해 주세요. 직접 요청하지 않았다면 이 메일을 무시하세요.`,
    '',
    `Your dadeul sign-in code is ${code}. It expires in ${expiresInMinutes} minutes.`,
  ].join('\n');
}

/** SMTP delivery through nodemailer. `SMTP_URL` e.g. `smtps://user:pass@smtp.example.com`. */
export class SmtpMailer implements Mailer {
  private readonly transport;

  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    this.transport = createTransport(smtpUrl);
  }

  async sendSignInCode(mail: SignInCodeMail): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      to: mail.to,
      subject: `다들 로그인 코드 ${mail.code}`,
      text: signInText(mail),
    });
  }
}

/**
 * Development and tests only: keeps the latest code per address in memory instead of sending
 * email. Read it with `GET /auth/dev/outbox?email=` when `DEV_AUTH=1`. Codes are never logged.
 */
export class DevOutboxMailer implements Mailer {
  private readonly latest = new Map<string, string>();

  async sendSignInCode({ to, code }: SignInCodeMail): Promise<void> {
    this.latest.set(to, code);
  }

  latestCode(to: string): string | undefined {
    return this.latest.get(to);
  }
}

/** Used when neither SMTP nor the dev outbox is configured. */
export class DisabledMailer implements Mailer {
  async sendSignInCode(): Promise<void> {
    throw new ServiceUnavailableException('Email sign-in is not configured on this server');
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
    new Logger('Mailer').warn('DEV_AUTH=1: sign-in codes go to the in-memory dev outbox');
    return new DevOutboxMailer();
  }
  return new DisabledMailer();
}
