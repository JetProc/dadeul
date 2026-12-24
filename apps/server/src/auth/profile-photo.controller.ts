import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Put,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import sharp from 'sharp';
import { RateLimiter } from '../mcp/rate-limiter.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CurrentUser } from './auth.decorators.js';
import type { AuthUser } from './auth.types.js';
import { assertSessionWrite } from './csrf.js';
import { isReviewer } from './review-accounts.js';

async function normalizePhoto(bytes: Buffer) {
  try {
    const image = sharp(bytes, { limitInputPixels: 25_000_000, failOn: 'warning' });
    const { format, pages } = await image.metadata();
    if (!['jpeg', 'png', 'webp'].includes(format) || (pages ?? 1) > 1) throw new Error();
    // Re-encode a single square frame. Sharp drops EXIF, GPS and other metadata by default.
    const full = await image.rotate().resize(512, 512).webp({ quality: 88 }).toBuffer();
    const thumb = await sharp(full).resize(96, 96).webp({ quality: 82 }).toBuffer();
    return { id: randomUUID(), image: new Uint8Array(full), thumbnail: new Uint8Array(thumb) };
  } catch {
    throw new BadRequestException('Invalid profile photo');
  }
}

@Controller()
export class ProfilePhotoController {
  private readonly uploads = new RateLimiter(10, Date.now);

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  @Put('auth/me/photo')
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0 } }),
  )
  async save(
    @CurrentUser() auth: AuthUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @UploadedFile() file?: { buffer: Buffer },
  ) {
    assertSessionWrite(req, auth);
    if (isReviewer(auth.userId)) throw new ForbiddenException();
    const wait = this.uploads.take(auth.userId);
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      throw new HttpException({ error: 'rate_limited' }, 429);
    }
    if (!file?.buffer.length) throw new BadRequestException();
    const photo = await normalizePhoto(file.buffer);
    const { id } = await this.prisma.profilePhoto.upsert({
      where: { userId: auth.userId },
      create: { userId: auth.userId, ...photo },
      update: photo,
      select: { id: true },
    });
    return { photoId: id };
  }

  @Delete('auth/me/photo')
  @HttpCode(204)
  async remove(@CurrentUser() auth: AuthUser, @Req() req: Request) {
    assertSessionWrite(req, auth);
    if (isReviewer(auth.userId)) throw new ForbiddenException();
    await this.prisma.profilePhoto.deleteMany({ where: { userId: auth.userId } });
  }

  @Get('profile-photos/:id')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async read(@CurrentUser() auth: AuthUser, @Param('id') id: string, @Query('size') size?: string) {
    const userId = auth.userId;
    const thumb = size === 'thumb';
    const photo = await this.prisma.profilePhoto.findFirst({
      where: {
        id,
        OR: [
          { userId },
          { user: { memberships: { some: { room: { members: { some: { userId } } } } } } },
        ],
      },
      select: { image: !thumb, thumbnail: thumb },
    });
    if (!photo) throw new NotFoundException();
    return new StreamableFile(thumb ? photo.thumbnail : photo.image, { type: 'image/webp' });
  }
}
