import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { EmailMigrationService } from './email-migration.service.js';
import { IdentityService } from './identity.service.js';
import { createMailer, MAILER } from './mailer.js';
import { NativeHandoffService } from './native-handoff.service.js';
import { ProfilePhotoController } from './profile-photo.controller.js';
import { ReviewLoginController } from './review-login.controller.js';
import { ReviewVideoController } from './review-video.controller.js';
import { SessionService } from './session.service.js';
import { SocialAuthController } from './social-auth.controller.js';
import { SocialAuthService } from './social-auth.service.js';

/** Accounts, sign-in and sessions. Registers the global HTTP auth guard. */
@Global()
@Module({
  controllers: [
    AuthController,
    ProfilePhotoController,
    SocialAuthController,
    ReviewLoginController,
    ReviewVideoController,
  ],
  providers: [
    SessionService,
    IdentityService,
    EmailMigrationService,
    SocialAuthService,
    NativeHandoffService,
    { provide: MAILER, useFactory: createMailer },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [SessionService],
})
export class AuthModule {}
