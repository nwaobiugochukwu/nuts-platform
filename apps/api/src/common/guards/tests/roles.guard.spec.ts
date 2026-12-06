import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AdminScope, ROLE } from '@prisma/client';
import { RolesGuard } from '../roles.guard';

describe('RolesGuard', () => {
  const createContext = (user?: { role: ROLE }, path = '/api/v1/orders') =>
    ({
      getHandler: jest.fn(),
      getClass: jest.fn(),
      switchToHttp: () => ({
        getRequest: () => ({ user, path, originalUrl: path }),
      }),
    }) as unknown as ExecutionContext;

  it('denies vendor tokens on customer-only routes', () => {
    const reflector = {
      getAllAndOverride: jest.fn((key: string) =>
        key === 'roles' ? [ROLE.USER] : false,
      ),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() =>
      guard.canActivate(createContext({ role: ROLE.VENDOR })),
    ).toThrow(ForbiddenException);
  });

  it('allows a user token on customer-only routes', () => {
    const reflector = {
      getAllAndOverride: jest.fn((key: string) =>
        key === 'roles' ? [ROLE.USER] : false,
      ),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(createContext({ role: ROLE.USER }))).toBe(true);
  });

  it('defers a public route role check until its route-scoped auth guard runs', () => {
    const reflector = {
      getAllAndOverride: jest.fn((key: string) =>
        key === 'roles' ? [ROLE.ADMIN] : true,
      ),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(
      guard.canActivate(createContext(undefined, '/api/v1/admin/auth/refresh')),
    ).toBe(true);
    expect(
      guard.canActivate(
        createContext({ role: ROLE.ADMIN }, '/api/v1/admin/auth/refresh'),
      ),
    ).toBe(true);
    expect(() =>
      guard.canActivate(
        createContext({ role: ROLE.VENDOR }, '/api/v1/admin/auth/refresh'),
      ),
    ).toThrow(ForbiddenException);
  });

  describe('NUTS-House-only admins', () => {
    const adminRoute = '/api/v1/admin/orders';
    const guardFor = (nutsHouseAccess: boolean) =>
      new RolesGuard({
        getAllAndOverride: jest.fn((key: string) => {
          if (key === 'roles') return [ROLE.ADMIN];
          if (key === 'nutsHouseAccess') return nutsHouseAccess;
          return false;
        }),
      } as unknown as Reflector);
    const admin = (adminScope: AdminScope) => ({
      role: ROLE.ADMIN,
      adminScope,
    });

    it('refuses a NUTS-House-only admin on any admin route not marked for NUTS House', () => {
      expect(() =>
        guardFor(false).canActivate(
          createContext(admin(AdminScope.NUTS_HOUSE), adminRoute),
        ),
      ).toThrow(ForbiddenException);
    });

    it('lets a NUTS-House-only admin use a route marked for NUTS House', () => {
      expect(
        guardFor(true).canActivate(
          createContext(
            admin(AdminScope.NUTS_HOUSE),
            '/api/v1/admin/fulfillment/inbound',
          ),
        ),
      ).toBe(true);
    });

    it('leaves a full admin unaffected, marked route or not', () => {
      expect(
        guardFor(false).canActivate(
          createContext(admin(AdminScope.FULL), adminRoute),
        ),
      ).toBe(true);
      expect(
        guardFor(true).canActivate(
          createContext(admin(AdminScope.FULL), adminRoute),
        ),
      ).toBe(true);
    });

    it('does not let a NUTS-House-only admin reach staff management', () => {
      expect(() =>
        guardFor(false).canActivate(
          createContext(admin(AdminScope.NUTS_HOUSE), '/api/v1/admin/staff'),
        ),
      ).toThrow(ForbiddenException);
    });
  });
});
