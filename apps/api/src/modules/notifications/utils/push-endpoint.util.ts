import { lookup as dnsLookup, promises as dns } from 'node:dns';
import { Agent } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

export const PUSH_REQUEST_TIMEOUT_MS = 10_000;
export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10;

export class UnsafePushEndpointError extends Error {
  /** True when the endpoint may become valid later (a DNS outage), so it must not be pruned. */
  constructor(
    reason: string,
    readonly transient = false,
  ) {
    super(reason);
    this.name = 'UnsafePushEndpointError';
  }
}

// Every range a browser push service can never legitimately live in: loopback, private,
// link-local (which includes the cloud metadata address 169.254.169.254), shared, reserved,
// documentation and multicast space, plus IPv6 forms that embed an IPv4 address.
const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** The IPv4 address inside an IPv4-mapped IPv6 address (::ffff:a.b.c.d or ::ffff:hhhh:hhhh). */
function embeddedIPv4(address: string): string | null {
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (dotted) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address);
  if (!hex) return null;
  const high = parseInt(hex[1], 16);
  const low = parseInt(hex[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

export function isBlockedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 0) return true;
  if (version === 6) {
    const mapped = embeddedIPv4(address);
    if (mapped) return blocked.check(mapped, 'ipv4');
    return blocked.check(address, 'ipv6');
  }
  return blocked.check(address, 'ipv4');
}

type Resolver = (hostname: string) => Promise<string[]>;

const resolveAll: Resolver = async (hostname) =>
  (await dns.lookup(hostname, { all: true })).map((entry) => entry.address);

/**
 * Accepts only what a browser push service endpoint really is: https on 443, a DNS name (never
 * an IP literal), no credentials, and every address it resolves to is public. Throws
 * UnsafePushEndpointError otherwise.
 */
export async function assertSafePushEndpoint(
  endpoint: string,
  resolve: Resolver = resolveAll,
): Promise<void> {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new UnsafePushEndpointError('Endpoint is not a valid URL');
  }
  if (url.protocol !== 'https:') {
    throw new UnsafePushEndpointError('Endpoint must use https');
  }
  if (url.username || url.password) {
    throw new UnsafePushEndpointError('Endpoint must not contain credentials');
  }
  if (url.port !== '' && url.port !== '443') {
    throw new UnsafePushEndpointError('Endpoint must use port 443');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0) {
    throw new UnsafePushEndpointError('Endpoint must be a host name');
  }
  let addresses: string[];
  try {
    addresses = await resolve(host);
  } catch {
    throw new UnsafePushEndpointError('Endpoint host did not resolve', true);
  }
  if (addresses.length === 0) {
    throw new UnsafePushEndpointError('Endpoint host did not resolve', true);
  }
  if (addresses.some(isBlockedAddress)) {
    throw new UnsafePushEndpointError('Endpoint resolves to a blocked address');
  }
}

/**
 * Validates the address the socket is really about to connect to, so a host that answered
 * with a public address during the pre-check cannot switch to an internal one afterwards
 * (DNS rebinding).
 */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, options, (error, address, family) => {
    if (error) {
      callback(error, address, family);
      return;
    }
    const resolved = Array.isArray(address)
      ? address.map((entry) => entry.address)
      : [address];
    if (resolved.some(isBlockedAddress)) {
      callback(
        new UnsafePushEndpointError('Endpoint resolves to a blocked address'),
        '',
        0,
      );
      return;
    }
    callback(null, address, family);
  });
};

export function createSafePushAgent(): Agent {
  return new Agent({ keepAlive: false, lookup: safeLookup });
}
