import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { ROLE } from '@prisma/client';
import type { Response } from 'express';
import { PrismaService } from '@api/infrastructure/database/prisma.service';
import { Public } from '@api/common/decorators/public.decorator';
import { StrictThrottle } from '@api/common/decorators/custom-throttler.decorator';
import { verifyUnsubscribeToken } from '@api/common/utils/unsubscribe-token.util';

const page = (title: string, body: string) =>
  `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head><body style="font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 20px;text-align:center;color:#111827"><h1 style="font-size:22px">${title}</h1>${body}</body></html>`;

/**
 * The link in promotional emails. Opening it only shows a confirmation button (mail scanners
 * open links automatically and must not unsubscribe anyone); the POST behind the button does the
 * change, and is also what mail clients call for one-click unsubscribe. The token is signed, so
 * no sign-in is needed and nobody can unsubscribe someone else.
 */
@ApiExcludeController()
@Public()
@Controller('notifications/unsubscribe')
export class UnsubscribeController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private claimsFor(token: string | undefined) {
    const secret = this.config.getOrThrow<string>('JWT_SECRET');
    return token ? verifyUnsubscribeToken(secret, token) : null;
  }

  @Get()
  @StrictThrottle()
  confirm(@Query('token') token: string | undefined, @Res() res: Response) {
    if (!this.claimsFor(token)) {
      return res
        .status(HttpStatus.BAD_REQUEST)
        .type('html')
        .send(
          page(
            'This link is not valid',
            '<p>It may be incomplete. You can manage email preferences from your account settings.</p>',
          ),
        );
    }
    const safe = encodeURIComponent(token as string);
    return res
      .type('html')
      .send(
        page(
          'Unsubscribe from promotional emails?',
          `<form method="post" action="?token=${safe}"><button type="submit" style="padding:12px 28px;font-size:16px;border:0;border-radius:8px;background:#7c3aed;color:#fff;cursor:pointer">Unsubscribe</button></form><p style="color:#667085;font-size:14px">Order and payment emails are not affected.</p>`,
        ),
      );
  }

  @Post()
  @StrictThrottle()
  @HttpCode(HttpStatus.OK)
  async unsubscribe(
    @Query('token') token: string | undefined,
    @Res() res: Response,
  ) {
    const claims = this.claimsFor(token);
    if (!claims) {
      return res
        .status(HttpStatus.BAD_REQUEST)
        .type('html')
        .send(page('This link is not valid', ''));
    }
    await this.prisma.notificationPreference.upsert({
      where: { userId_role: { userId: claims.userId, role: ROLE.USER } },
      create: {
        userId: claims.userId,
        role: ROLE.USER,
        [claims.category]: false,
      },
      update: { [claims.category]: false },
    });
    return res
      .type('html')
      .send(
        page(
          'You have been unsubscribed',
          '<p>You will no longer receive promotional emails from us.</p>',
        ),
      );
  }
}
