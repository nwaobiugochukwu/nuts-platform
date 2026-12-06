import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminScope, ROLE } from '@prisma/client';
import { IS_PUBLIC_KEY } from '@api/common/decorators/public.decorator';
import { IS_OPTIONAL_AUTH_KEY } from '@api/common/decorators/optional-auth.decorator';
import { ROLES_KEY } from '@api/common/decorators/role.decorator';
import { NUTS_HOUSE_ACCESS_KEY } from '@api/common/decorators/nuts-house-access.decorator';

type AuthUser = {
  id: string;
  email: string;
  role: ROLE;
  adminScope?: AdminScope;
};

@Injectable()
export class RolesGuard implements CanActivate {
  private readonly logger = new Logger(RolesGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const isOptional = this.reflector.getAllAndOverride<boolean>(
      IS_OPTIONAL_AUTH_KEY,
      [context.getHandler(), context.getClass()],
    );

    const request = context
      .switchToHttp()
      .getRequest<{ user?: AuthUser; path?: string; originalUrl?: string }>();
    const path = request.originalUrl || request.path || '';

    // Hard security gate for all admin routes:
    // Any endpoint matching /admin (unless explicitly decorated with @Public() like login/setup) strictly requires ROLE.ADMIN
    const isAdminRoute = /\/api\/v\d+\/admin\b|\/admin\b/i.test(path);
    if (isAdminRoute && !isPublic) {
      const user = request.user;
      if (!user || user.role !== ROLE.ADMIN) {
        this.logger.warn(
          {
            event: 'authorization_denied',
            requiredRole: ROLE.ADMIN,
            actualRole: user?.role ?? 'anonymous',
          },
          'Admin route role check failed',
        );
        throw new ForbiddenException(
          'Access denied: Administrator privileges required.',
        );
      }

      // NUTS-House-only admins may use the routes marked @NutsHouseAccess() and nothing else.
      if (user.adminScope === AdminScope.NUTS_HOUSE) {
        const nutsHouseAllowed = this.reflector.getAllAndOverride<boolean>(
          NUTS_HOUSE_ACCESS_KEY,
          [context.getHandler(), context.getClass()],
        );
        if (!nutsHouseAllowed) {
          this.logger.warn(
            { event: 'authorization_denied', adminScope: user.adminScope },
            'NUTS-House-only admin used a route outside NUTS House console',
          );
          throw new ForbiddenException(
            'Access denied: your account can only use NUTS House console.',
          );
        }
      }
    }

    const requiredRoles = this.reflector.getAllAndOverride<ROLE[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const user = request.user;

    if (!user) {
      // Global guards run before route-scoped auth guards, including on public
      // refresh routes. Defer their role check until request.user is available.
      if (isPublic || isOptional) {
        return true;
      }

      this.logger.warn(
        {
          event: 'authorization_denied',
          requiredRoles,
          actualRole: 'anonymous',
        },
        'Role check failed for unauthenticated request',
      );
      throw new ForbiddenException('Access denied: User is not authenticated.');
    }

    if (!requiredRoles.includes(user.role)) {
      this.logger.warn(
        {
          event: 'authorization_denied',
          requiredRoles,
          actualRole: user.role,
        },
        'Role check failed for authenticated request',
      );
      throw new ForbiddenException(`Access denied`);
    }

    return true;
  }
}
