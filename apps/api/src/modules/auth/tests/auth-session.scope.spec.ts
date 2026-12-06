import { AdminScope, ROLE } from '@prisma/client';
import { AuthSessionService } from '../services/auth-session.service';

describe('AuthSessionService admin scope', () => {
  const payload = { sub: 'a1', role: ROLE.ADMIN, tokenVersion: 0 } as never;

  const build = (account: object, cached?: object) => {
    const redis = {
      get: jest.fn().mockResolvedValue(cached ? JSON.stringify(cached) : null),
      set: jest.fn().mockResolvedValue('OK'),
    };
    const prisma = {
      admin: { findUnique: jest.fn().mockResolvedValue(account) },
    };
    const service = new AuthSessionService(prisma as never, redis as never);
    return { service, prisma, redis };
  };

  const base = {
    id: 'a1',
    email: 'hub@nuts.dev',
    firstName: null,
    lastName: null,
    role: ROLE.ADMIN,
    isActive: true,
    tokenVersion: 0,
  };

  it('puts a hub-only admin’s scope on the request user', async () => {
    const { service } = build({ ...base, scope: AdminScope.HUB });
    const user = await service.validateAccessToken(payload);
    expect(user.adminScope).toBe(AdminScope.HUB);
  });

  it('gives a full admin the full scope', async () => {
    const { service } = build({ ...base, scope: AdminScope.FULL });
    expect((await service.validateAccessToken(payload)).adminScope).toBe(
      AdminScope.FULL,
    );
  });

  it('reads the account again when a cached admin stamp has no scope, instead of guessing', async () => {
    const { service, prisma } = build(
      { ...base, scope: AdminScope.HUB },
      { ...base },
    );
    const user = await service.validateAccessToken(payload);
    expect(prisma.admin.findUnique).toHaveBeenCalled();
    expect(user.adminScope).toBe(AdminScope.HUB);
  });

  it('uses a cached stamp that has a scope', async () => {
    const { service, prisma } = build(
      { ...base, scope: AdminScope.FULL },
      { ...base, scope: AdminScope.HUB },
    );
    const user = await service.validateAccessToken(payload);
    expect(prisma.admin.findUnique).not.toHaveBeenCalled();
    expect(user.adminScope).toBe(AdminScope.HUB);
  });

  it('adds no admin scope for customers or vendors', async () => {
    const service = new AuthSessionService(
      {
        user: {
          findUnique: jest.fn().mockResolvedValue({ ...base, role: ROLE.USER }),
        },
      } as never,
      undefined as never,
    );
    const user = await service.validateAccessToken({
      sub: 'u1',
      role: ROLE.USER,
      tokenVersion: 0,
    } as never);
    expect(user.adminScope).toBeUndefined();
  });
});
