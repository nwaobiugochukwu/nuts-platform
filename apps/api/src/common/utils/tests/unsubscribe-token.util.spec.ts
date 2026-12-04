import {
  createUnsubscribeToken,
  verifyUnsubscribeToken,
} from '../unsubscribe-token.util';

describe('unsubscribe token', () => {
  const claims = { userId: 'u1', category: 'marketingPromos' as const };

  it('round-trips genuine claims', () => {
    const token = createUnsubscribeToken('secret', claims);
    expect(verifyUnsubscribeToken('secret', token)).toEqual(claims);
  });

  it('rejects a token signed with another secret', () => {
    const token = createUnsubscribeToken('other', claims);
    expect(verifyUnsubscribeToken('secret', token)).toBeNull();
  });

  it('rejects a tampered body', () => {
    const [, signature] = createUnsubscribeToken('secret', claims).split('.');
    const forged = Buffer.from(
      JSON.stringify({ userId: 'victim', category: 'marketingPromos' }),
    ).toString('base64url');
    expect(
      verifyUnsubscribeToken('secret', `${forged}.${signature}`),
    ).toBeNull();
  });

  it.each(['', 'abc', 'a.b.c', '.'])('rejects malformed input %j', (t) => {
    expect(verifyUnsubscribeToken('secret', t)).toBeNull();
  });
});
