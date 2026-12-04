import webpush from 'web-push';
import { checkVapidKeys } from '../utils/vapid-keys.util';

describe('checkVapidKeys', () => {
  const pair = webpush.generateVAPIDKeys();

  it('accepts a pair made by web-push', () => {
    expect(checkVapidKeys(pair.publicKey, pair.privateKey)).toEqual({
      ok: true,
    });
  });

  it('rejects a public key from a different pair', () => {
    const other = webpush.generateVAPIDKeys();
    const result = checkVapidKeys(other.publicKey, pair.privateKey);
    expect(result).toMatchObject({ ok: false });
    expect((result as { reason: string }).reason).toMatch(/does not belong/);
  });

  it('rejects a key of the wrong length', () => {
    expect(checkVapidKeys('abc', pair.privateKey)).toMatchObject({
      ok: false,
    });
    expect(checkVapidKeys(pair.publicKey, 'abc')).toMatchObject({ ok: false });
  });

  it('rejects 65 bytes that are not a point on the curve', () => {
    const bogus = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]);
    const result = checkVapidKeys(bogus.toString('base64url'), pair.privateKey);
    expect(result).toMatchObject({ ok: false });
    expect((result as { reason: string }).reason).toMatch(/curve/);
  });
});
