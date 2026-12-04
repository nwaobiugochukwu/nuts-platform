import { createHmac, timingSafeEqual } from 'node:crypto';

/** The categories a one-click link may switch off. Only promotional mail needs one. */
export const UNSUBSCRIBE_CATEGORIES = ['marketingPromos'] as const;
export type UnsubscribeCategory = (typeof UNSUBSCRIBE_CATEGORIES)[number];

export interface UnsubscribeClaims {
  userId: string;
  category: UnsubscribeCategory;
}

// A key derived from the signing secret, so a token can never be replayed as another kind of token.
const keyFor = (secret: string) =>
  createHmac('sha256', secret).update('unsubscribe-v1').digest();

const sign = (secret: string, body: string) =>
  createHmac('sha256', keyFor(secret)).update(body).digest('base64url');

/** `<base64url claims>.<signature>`: stateless, so it works from an email days later. */
export function createUnsubscribeToken(
  secret: string,
  claims: UnsubscribeClaims,
): string {
  const body = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${body}.${sign(secret, body)}`;
}

/** The claims if the token is genuine and well-formed, otherwise null. */
export function verifyUnsubscribeToken(
  secret: string,
  token: string,
): UnsubscribeClaims | null {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(secret, body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return null;
  }
  try {
    const claims = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8'),
    ) as Partial<UnsubscribeClaims>;
    if (
      typeof claims.userId !== 'string' ||
      !UNSUBSCRIBE_CATEGORIES.includes(claims.category as UnsubscribeCategory)
    ) {
      return null;
    }
    return { userId: claims.userId, category: claims.category! };
  } catch {
    return null;
  }
}
