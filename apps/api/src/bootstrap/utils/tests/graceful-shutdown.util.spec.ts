import { createServer, request } from 'http';
import type { AddressInfo } from 'net';
import { drainHttpServer } from '../graceful-shutdown.util';

describe('drainHttpServer', () => {
  it('lets an in-flight request finish before resolving', async () => {
    const order: string[] = [];
    let seen!: () => void;
    const requestSeen = new Promise<void>((r) => (seen = r));
    const server = createServer((_req, res) => {
      seen();
      setTimeout(() => {
        order.push('response');
        res.end('done');
      }, 100);
    });
    await new Promise<void>((r) => server.listen(0, r));
    const { port } = server.address() as AddressInfo;
    const body = new Promise<string>((resolve) => {
      request({ port, agent: false }, (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve(data));
      }).end();
    });
    await requestSeen;

    await drainHttpServer(server, 2000);
    order.push('drained');

    expect(await body).toBe('done');
    expect(order).toEqual(['response', 'drained']);
  });

  it('gives up after the timeout when a request never finishes', async () => {
    let seen!: () => void;
    const requestSeen = new Promise<void>((r) => (seen = r));
    const server = createServer(() => seen());
    await new Promise<void>((r) => server.listen(0, r));
    const { port } = server.address() as AddressInfo;
    const req = request({ port, agent: false }).on('error', () => undefined);
    req.end();
    await requestSeen;

    const started = Date.now();
    await drainHttpServer(server, 150);

    expect(Date.now() - started).toBeLessThan(1500);
  });
});
