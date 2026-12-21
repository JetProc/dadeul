import { isAbsolute } from 'node:path';
import { Controller, Get, NotFoundException, Req, Res } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import type { AuthedRequest } from './auth.decorators.js';
import { extractCredential } from './credentials.js';
import { reviewAccounts } from './review-accounts.js';

export const REVIEW_VIDEO_INTERNAL_ROUTE = '/internal/review-video';

export function protectReviewVideoResponse(req: Request, res: Response, next: NextFunction): void {
  res.set({
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    Vary: 'Cookie',
  });
  // Ignore conditional validators on the private route and authenticate each read, including seeks.
  delete req.headers['if-none-match'];
  delete req.headers['if-modified-since'];
  delete req.headers['if-match'];
  delete req.headers['if-unmodified-since'];
  delete req.headers['if-range'];
  next();
}

@Controller(REVIEW_VIDEO_INTERNAL_ROUTE)
export class ReviewVideoController {
  @Get()
  play(@Req() req: AuthedRequest, @Res() res: Response): void {
    const file = process.env.REVIEW_VIDEO_FILE;
    const portal = process.env.REVIEW_VIDEO_PORTAL;
    const reviewer = reviewAccounts().find((account) => account.portal === portal);
    if (
      process.env.REVIEW_VIDEO_ENABLED !== '1' ||
      process.env.REVIEW_LOGIN_ENABLED !== '1' ||
      !file ||
      !isAbsolute(file) ||
      req.originalUrl !== REVIEW_VIDEO_INTERNAL_ROUTE ||
      req.get('X-Dadeul-Review-Video') !== '1' ||
      extractCredential(req.headers)?.source !== 'cookie' ||
      !reviewer?.userId ||
      !reviewer.roomId ||
      !reviewer.hash ||
      req.authUser?.userId !== reviewer.userId ||
      req.authUser.reviewPortal !== portal
    ) {
      throw new NotFoundException();
    }

    res.type('video/mp4').sendFile(file, { cacheControl: false, lastModified: false }, (error) => {
      if (!error) return;
      // Filesystem and transport details must not escape to error logs or responses.
      if (res.headersSent) {
        res.destroy();
        return;
      }
      for (const header of [
        'Content-Type',
        'Content-Length',
        'Content-Range',
        'Accept-Ranges',
        'ETag',
      ]) {
        res.removeHeader(header);
      }
      res.status('status' in error && error.status === 416 ? 416 : 404).end();
    });
  }
}
