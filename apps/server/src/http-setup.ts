import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  protectReviewVideoResponse,
  REVIEW_VIDEO_INTERNAL_ROUTE,
} from './auth/review-video.controller.js';
import { installPrivacyLogging } from './common/privacy-logging.js';

/**
 * Number of reverse proxies in front of the server whose `X-Forwarded-For` is trusted
 * (`TRUST_PROXY_HOPS`). 0 by default: `req.ip` is the socket address. Behind deploy/Caddyfile
 * it is 1, so per-address limits (dynamic registration, CIMD fetches) see the real client.
 */
export function trustProxyHops(): number {
  const hops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  return Number.isInteger(hops) && hops > 0 ? hops : 0;
}

/** HTTP settings shared by main.ts and the e2e test app. */
export function configureHttp(app: INestApplication): void {
  const hops = trustProxyHops();
  if (hops > 0) (app as NestExpressApplication).set('trust proxy', hops);
  app.use(installPrivacyLogging);
  app.use(REVIEW_VIDEO_INTERNAL_ROUTE, protectReviewVideoResponse);
}
