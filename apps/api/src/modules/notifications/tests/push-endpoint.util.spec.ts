import {
  UnsafePushEndpointError,
  assertSafePushEndpoint,
  createSafePushAgent,
  isBlockedAddress,
} from '../utils/push-endpoint.util';

describe('isBlockedAddress', () => {
  it.each([
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.5',
    '172.31.255.255',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
    'not-an-ip',
    '',
  ])('blocks %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '172.15.0.1',
    '172.32.0.1',
    '142.250.80.46',
    '2607:f8b0:4004:c1b::5f',
    '::ffff:8.8.8.8',
  ])('allows the public address %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

describe('assertSafePushEndpoint', () => {
  const publicHost = jest.fn().mockResolvedValue(['142.250.80.46']);

  beforeEach(() => {
    publicHost.mockClear();
  });

  it('accepts an https endpoint on a public host', async () => {
    await expect(
      assertSafePushEndpoint(
        'https://fcm.googleapis.com/fcm/send/abc123',
        publicHost,
      ),
    ).resolves.toBeUndefined();
    expect(publicHost).toHaveBeenCalledWith('fcm.googleapis.com');
  });

  it('accepts an explicit port 443', async () => {
    await expect(
      assertSafePushEndpoint('https://push.example.com:443/x', publicHost),
    ).resolves.toBeUndefined();
  });

  it.each([
    ['plain http', 'http://push.example.com/x'],
    ['another scheme', 'ftp://push.example.com/x'],
    ['credentials in the URL', 'https://user:pass@push.example.com/x'],
    ['a non-standard port', 'https://push.example.com:5432/x'],
    ['an IPv4 literal', 'https://8.8.8.8/x'],
    ['a loopback literal', 'https://127.0.0.1/x'],
    ['the metadata address', 'https://169.254.169.254/latest/meta-data'],
    ['an IPv6 literal', 'https://[2607:f8b0:4004:c1b::5f]/x'],
    ['an IPv6 loopback literal', 'https://[::1]/x'],
    ['garbage', 'not a url'],
  ])('rejects %s without resolving it', async (_label, endpoint) => {
    await expect(assertSafePushEndpoint(endpoint, publicHost)).rejects.toThrow(
      UnsafePushEndpointError,
    );
    expect(publicHost).not.toHaveBeenCalled();
  });

  it.each([
    ['loopback', ['127.0.0.1']],
    ['a private network', ['10.0.0.8']],
    ['the metadata address', ['169.254.169.254']],
    ['an internal Docker address', ['172.18.0.4']],
    ['an IPv6 unique-local address', ['fd00::1']],
    ['a mapped IPv4 loopback', ['::ffff:127.0.0.1']],
    ['a mix where one address is private', ['142.250.80.46', '10.0.0.8']],
  ])('rejects a host that resolves to %s', async (_label, addresses) => {
    const resolve = jest.fn().mockResolvedValue(addresses);

    await expect(
      assertSafePushEndpoint('https://push.example.com/x', resolve),
    ).rejects.toThrow('blocked address');
  });

  it('flags a host that does not resolve as transient, so it is not pruned', async () => {
    const resolve = jest.fn().mockRejectedValue(new Error('ENOTFOUND'));

    const error = await assertSafePushEndpoint(
      'https://push.example.com/x',
      resolve,
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafePushEndpointError);
    expect((error as UnsafePushEndpointError).transient).toBe(true);
  });

  it('flags an empty answer as transient too', async () => {
    const error = await assertSafePushEndpoint(
      'https://push.example.com/x',
      jest.fn().mockResolvedValue([]),
    ).catch((e: unknown) => e);

    expect((error as UnsafePushEndpointError).transient).toBe(true);
  });

  it('flags unsafe endpoints as permanent', async () => {
    const error = await assertSafePushEndpoint(
      'http://push.example.com/x',
      publicHost,
    ).catch((e: unknown) => e);

    expect((error as UnsafePushEndpointError).transient).toBe(false);
  });
});

type LookupFn = (
  hostname: string,
  options: object,
  callback: (error: unknown) => void,
) => void;

describe('createSafePushAgent', () => {
  it('refuses to connect to a host that resolves to a loopback address', async () => {
    const agent = createSafePushAgent();
    const lookup = (agent.options as { lookup: LookupFn }).lookup;

    // "localhost" resolves to loopback on every machine this runs on.
    const error = await new Promise<unknown>((resolve) => {
      lookup('localhost', {}, (err: unknown) => resolve(err));
    });

    expect(error).toBeInstanceOf(UnsafePushEndpointError);
    agent.destroy();
  });

  it('handles the all-addresses lookup form used by modern Node', async () => {
    const agent = createSafePushAgent();
    const lookup = (agent.options as { lookup: LookupFn }).lookup;

    const error = await new Promise<unknown>((resolve) => {
      lookup('localhost', { all: true }, (err: unknown) => resolve(err));
    });

    expect(error).toBeInstanceOf(UnsafePushEndpointError);
    agent.destroy();
  });
});
