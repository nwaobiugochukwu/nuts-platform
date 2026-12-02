import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Request } from 'express';
import { ROLE } from '@prisma/client';
import { PlatformConfigProvider } from '@api/common/providers/platform-config.provider';

/**
 * Routes that stay reachable in maintenance mode. Keep this list as small as possible: every entry is a
 * way around the switch. The Paystack webhook is here because a payment the customer already made must
 * still be recorded; blocking it only delays the confirmation until Paystack retries.
 */
const MAINTENANCE_BYPASS_PREFIXES: readonly string[] = [
  '/api/v1/admin/auth',
  '/api/v1/auth/admin',
  '/api/v1/health',
  '/api/v1/payments/webhook',
];

interface AuthenticatedRequest extends Request {
  user?: { role?: ROLE };
}

function isBypassed(req: Request): boolean {
  if (req.method === 'OPTIONS') return true;

  const path = req.path.toLowerCase().replace(/\/+$/, '') || '/';
  return MAINTENANCE_BYPASS_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

@Injectable()
export class MaintenanceModeGuard implements CanActivate {
  constructor(private readonly platform: PlatformConfigProvider) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();

    // Authentication and role guards run first. Any valid administrator can
    // continue using the admin app, including shared APIs such as notifications.
    if (req.user?.role === ROLE.ADMIN || isBypassed(req)) return true;

    // Never throws: if the database cannot be read it returns the last known value (or the safe defaults).
    const config = await this.platform.getPlatformConfig();

    if (!config.maintenanceMode) return true;

    throw new ServiceUnavailableException({
      statusCode: 503,
      error: 'Service Unavailable',
      message:
        config.maintenanceMessage ??
        config.announcement ??
        'The platform is currently under maintenance.',
      maintenanceMode: true,
    });
  }
}
