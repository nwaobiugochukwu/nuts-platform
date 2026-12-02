import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformConfigProvider } from '@api/common/providers/platform-config.provider';

/**
 * Discriminator stored in route metadata by the @RegistrationType() decorator.
 *
 * - `'user'`   → checked against `allowRegistrations`
 * - `'vendor'` → checked against `allowVendorRegistrations`
 */
export const REGISTRATION_TYPE_KEY = 'registrationType';

/** The possible registration gate values. */
export type RegistrationKind = 'user' | 'vendor';

/**
 * Guard that blocks customer or vendor registration endpoints when
 * the corresponding platform-config flag is disabled.
 *
 * Usage:
 *   @UseGuards(RegistrationsGuard)
 *   @RegistrationType('user')           ← customer registration endpoint
 *   async register(…) { … }
 *
 *   @UseGuards(RegistrationsGuard)
 *   @RegistrationType('vendor')         ← vendor registration endpoint
 *   async register(…) { … }
 *
 * The switch lives in the database (Redis only caches it). If the database
 * cannot be read, the platform service returns the last known value, or the
 * safe default (registrations open), so an outage never changes who may sign up.
 */
@Injectable()
export class RegistrationsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly platform: PlatformConfigProvider,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const kind = this.reflector.getAllAndOverride<RegistrationKind | undefined>(
      REGISTRATION_TYPE_KEY,
      [context.getHandler(), context.getClass()],
    );

    // If no @RegistrationType() decorator is present, skip the guard.
    if (!kind) return true;

    // Never throws: if the database cannot be read it returns the last known value (or the safe
    // defaults, registrations open), so a Redis or database outage never changes who may sign up.
    const config = await this.platform.getPlatformConfig();

    const allowed =
      kind === 'vendor'
        ? config.allowVendorRegistrations
        : config.allowRegistrations;

    if (!allowed) {
      const label =
        kind === 'vendor' ? 'Vendor registrations' : 'Registrations';
      throw new ServiceUnavailableException(
        `${label} are currently disabled by the platform administrator.`,
      );
    }

    return true;
  }
}
