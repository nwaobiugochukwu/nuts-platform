import type { Response } from 'express';
import { AuthCookieService } from '../services/auth-cookie.service';
import type { AuthTokens } from '../types/auth.types';

const tokens = { accessToken: 'a', refreshToken: 'r' } as AuthTokens;

type Settings = Record<string, string | boolean | undefined>;

const build = (settings: Settings = {}) => {
  const all: Settings = {
    NODE_ENV: 'development',
    JWT_ACCESS_EXPIRES_IN: '15m',
    JWT_REFRESH_EXPIRES_IN: '7d',
    ...settings,
  };
  const config = {
    get: (key: string) => all[key],
    getOrThrow: (key: string) => {
      if (all[key] === undefined) throw new Error(`${key} missing`);
      return all[key];
    },
  };
  return new AuthCookieService(config as never);
};

const response = () => {
  const res = { cookie: jest.fn(), clearCookie: jest.fn() };
  return { res, asResponse: res as unknown as Response };
};

describe('AuthCookieService', () => {
  describe('cookie flags', () => {
    it('sets HttpOnly cookies with the lifetimes of the tokens', () => {
      const { res, asResponse } = response();

      build().setAuthCookies(asResponse, tokens, 'user');

      expect(res.cookie).toHaveBeenCalledTimes(2);
      const [accessCall, refreshCall] = res.cookie.mock.calls;
      expect(accessCall[2]).toMatchObject({
        httpOnly: true,
        maxAge: 15 * 60_000,
        path: '/',
      });
      expect(refreshCall[2]).toMatchObject({
        httpOnly: true,
        maxAge: 7 * 86_400_000,
        path: '/',
      });
    });

    it('is Lax and not Secure for local development', () => {
      const { res, asResponse } = response();
      build().setAuthCookies(asResponse, tokens);
      expect(res.cookie.mock.calls[0][2]).toMatchObject({
        sameSite: 'lax',
        secure: false,
      });
    });

    it.each(['production', 'staging'])(
      'is SameSite=None and Secure in %s unless told otherwise',
      (NODE_ENV) => {
        const { res, asResponse } = response();
        build({ NODE_ENV }).setAuthCookies(asResponse, tokens);
        expect(res.cookie.mock.calls[0][2]).toMatchObject({
          sameSite: 'none',
          secure: true,
        });
      },
    );

    it('refuses SameSite=None without Secure (browsers would drop the cookie)', () => {
      expect(() =>
        build({ COOKIE_SAME_SITE: 'none', COOKIE_SECURE: 'false' }),
      ).toThrow(/SameSite=None cookies require Secure/);
    });

    it('refuses a SameSite value that is not lax, strict or none', () => {
      expect(() => build({ COOKIE_SAME_SITE: 'sometimes' })).toThrow(
        /must be lax, strict, or none/,
      );
    });

    it('accepts the old AUTH_COOKIE_* names', () => {
      const { res, asResponse } = response();
      build({ AUTH_COOKIE_SAME_SITE: 'strict' }).setAuthCookies(
        asResponse,
        tokens,
      );
      expect(res.cookie.mock.calls[0][2]).toMatchObject({ sameSite: 'strict' });
    });
  });

  describe('cookie domain', () => {
    const domainOf = (settings: Settings) => {
      const { res, asResponse } = response();
      build(settings).setAuthCookies(asResponse, tokens);
      return res.cookie.mock.calls[0][2].domain as string | undefined;
    };

    it('is host-only by default, and for localhost', () => {
      expect(domainOf({})).toBeUndefined();
      expect(domainOf({ COOKIE_DOMAIN: 'localhost' })).toBeUndefined();
      expect(domainOf({ COOKIE_DOMAIN: '127.0.0.1' })).toBeUndefined();
    });

    it('strips a protocol, port and path from a configured domain', () => {
      expect(domainOf({ COOKIE_DOMAIN: 'https://shop.test:5173/path' })).toBe(
        'shop.test',
      );
      expect(domainOf({ COOKIE_DOMAIN: 'shop.test:3000' })).toBe('shop.test');
    });

    it('is never bound to a domain in production', () => {
      expect(
        domainOf({ NODE_ENV: 'production', COOKIE_DOMAIN: 'shop.test' }),
      ).toBeUndefined();
    });
  });

  describe('roles', () => {
    it('keeps a separate cookie pair for each role', () => {
      const names = (role: 'user' | 'vendor' | 'admin') => {
        const { res, asResponse } = response();
        build().setAuthCookies(asResponse, tokens, role);
        return res.cookie.mock.calls.map((c) => c[0]);
      };
      const all = [names('user'), names('vendor'), names('admin')].flat();

      // Six cookies, six different names: one role signing in never overwrites another's.
      expect(new Set(all).size).toBe(6);
    });

    it('signing a vendor out never touches the customer cookies', () => {
      const { res, asResponse } = response();

      build().clearAuthCookies(asResponse, 'vendor');

      const cleared = res.clearCookie.mock.calls.map((c) => c[0]);
      expect(cleared).toEqual(['vendorAccessToken', 'vendorRefreshToken']);
    });

    it('signing a customer out also clears the legacy cookie names', () => {
      const { res, asResponse } = response();

      build().clearAuthCookies(asResponse, 'user');

      const cleared = res.clearCookie.mock.calls.map((c) => c[0]);
      expect(cleared).toEqual(
        expect.arrayContaining(['access_token', 'refresh_token']),
      );
      expect(cleared).toHaveLength(4);
    });
  });

  describe('token lifetimes', () => {
    it.each(['15', '1w', 'abc', ''])('refuses the expiry %j', (value) => {
      expect(() => build({ JWT_ACCESS_EXPIRES_IN: value })).toThrow(
        /Invalid JWT expiration format/,
      );
    });

    it('understands seconds, minutes, hours and days', () => {
      const lifetime = (value: string) => {
        const { res, asResponse } = response();
        build({ JWT_ACCESS_EXPIRES_IN: value }).setAuthCookies(
          asResponse,
          tokens,
        );
        return res.cookie.mock.calls[0][2].maxAge as number;
      };
      expect(lifetime('30s')).toBe(30_000);
      expect(lifetime('2h')).toBe(7_200_000);
      expect(lifetime('1d')).toBe(86_400_000);
    });
  });
});
