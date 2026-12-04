import { ECDH, createECDH } from 'node:crypto';

export type VapidKeyCheck = { ok: true } | { ok: false; reason: string };

const fromBase64Url = (value: string): Buffer =>
  Buffer.from(value.trim().replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/**
 * Checks a VAPID key pair the way a push service would, before the app hands the public key to
 * browsers. A malformed or mismatched pair is the usual cause of the browser error "Registration
 * failed - push service error": the browser cannot say what is wrong, so the server must.
 *
 * - the public key is a 65-byte uncompressed P-256 point that really lies on the curve;
 * - the private key is a 32-byte P-256 scalar;
 * - the private key produces exactly that public key.
 */
export function checkVapidKeys(
  publicKey: string,
  privateKey: string,
): VapidKeyCheck {
  const pub = fromBase64Url(publicKey);
  const priv = fromBase64Url(privateKey);

  if (pub.length !== 65 || pub[0] !== 0x04) {
    return {
      ok: false,
      reason: `VAPID_PUBLIC_KEY must be a 65-byte uncompressed P-256 key (base64url), got ${pub.length} bytes`,
    };
  }
  if (priv.length !== 32) {
    return {
      ok: false,
      reason: `VAPID_PRIVATE_KEY must be a 32-byte P-256 key (base64url), got ${priv.length} bytes`,
    };
  }

  try {
    // Throws when the point is not on the curve.
    ECDH.convertKey(pub, 'prime256v1', undefined, undefined, 'uncompressed');
  } catch {
    return {
      ok: false,
      reason: 'VAPID_PUBLIC_KEY is not a valid point on the P-256 curve',
    };
  }

  try {
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(priv);
    if (!ecdh.getPublicKey().equals(pub)) {
      return {
        ok: false,
        reason:
          'VAPID_PUBLIC_KEY does not belong to VAPID_PRIVATE_KEY; generate a fresh pair with `npm run push:keys`',
      };
    }
  } catch {
    return { ok: false, reason: 'VAPID_PRIVATE_KEY is not a valid P-256 key' };
  }

  return { ok: true };
}
