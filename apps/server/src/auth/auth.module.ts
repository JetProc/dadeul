import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { EmailSignInService } from './email-sign-in.service.js';
import { IdentityService } from './identity.service.js';
import { createMailer, MAILER } from './mailer.js';
import { NativeHandoffService } from './native-handoff.service.js';
import { ReviewLoginController } from './review-login.controller.js';
import { SessionService } from './session.service.js';

/** Accounts, sign-in and sessions. Registers the global HTTP auth guard. */
@Global()
@Module({
  controllers: [AuthController, ReviewLoginController],
  providers: [
    SessionService,
    IdentityService,
    EmailSignInService,
    NativeHandoffService,
    { provide: MAILER, useFactory: createMailer },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [SessionService],
})
export class AuthModule {}
