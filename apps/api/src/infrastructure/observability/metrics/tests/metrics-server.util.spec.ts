import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  createMetricsHandler,
  metricsTokenRequired,
} from '../metrics-server.util';

describe('metricsTokenRequired', () => {
  it('is false only in development', () => {
    expect(metricsTokenRequired({ NODE_ENV: 'development' })).toBe(false);
    expect(metricsTokenRequired({ NODE_ENV: ' Development ' })).toBe(false);
  });

  it.each(['production', 'staging', 'test', '', '   ', 'dev'])(
    'is true for NODE_ENV="%s"',
    (value) => {
      expect(metricsTokenRequired({ NODE_ENV: value })).toBe(true);
    },
  );

  it('is true when NODE_ENV is missing, so forgetting it fails closed', () => {
    expect(metricsTokenRequired({})).toBe(true);
  });
});

describe('createMetricsHandler', () => {
  const metricsSource = () => ({
    render: jest.fn().mockResolvedValue('nuts_up 1\n'),
    contentType: 'text/plain; version=0.0.4',
  });

  /** Runs the handler against a fake request and waits for the response to finish. */
  async function scrape(
    env: NodeJS.ProcessEnv,
    request: { url?: string; authorization?: string } = {},
    source = metricsSource(),
  ) {
    const handler = createMetricsHandler(source, env);
    let status = 0;
    let body: string | undefined;
    await new Promise<void>((resolve) => {
      const res: { writeHead: jest.Mock; end: jest.Mock } = {
        writeHead: jest.fn((code: number) => {
          status = code;
          return res;
        }),
        end: jest.fn((chunk?: string) => {
          body = chunk;
          resolve();
        }),
      };
      handler(
        {
          url: request.url ?? '/metrics',
          headers: { authorization: request.authorization },
        } as IncomingMessage,
        res as unknown as ServerResponse,
      );
    });
    return { status, body, source };
  }

  describe('in development', () => {
    const dev = { NODE_ENV: 'development' };

    it('serves metrics without a token', async () => {
      const { status, body } = await scrape(dev);
      expect(status).toBe(200);
      expect(body).toBe('nuts_up 1\n');
    });

    it('still enforces a token when one is configured', async () => {
      const env = { ...dev, METRICS_TOKEN: 's3cret' };

      expect((await scrape(env)).status).toBe(401);
      expect(
        (await scrape(env, { authorization: 'Bearer wrong' })).status,
      ).toBe(401);
      expect(
        (await scrape(env, { authorization: 'Bearer s3cret' })).status,
      ).toBe(200);
    });
  });

  describe.each(['production', 'staging', 'test', undefined])(
    'with NODE_ENV=%s',
    (nodeEnv) => {
      const env = nodeEnv === undefined ? {} : { NODE_ENV: nodeEnv };

      it('refuses to serve metrics when no token is configured', async () => {
        const { status, body, source } = await scrape(env);

        expect(status).toBe(503);
        expect(body).toBeUndefined();
        expect(source.render).not.toHaveBeenCalled();
      });

      it('treats a blank token as no token', async () => {
        const { status } = await scrape({ ...env, METRICS_TOKEN: '   ' });

        expect(status).toBe(503);
      });

      it('requires the bearer token when one is configured', async () => {
        const withToken = { ...env, METRICS_TOKEN: 's3cret' };

        expect((await scrape(withToken)).status).toBe(401);
        expect(
          (await scrape(withToken, { authorization: 's3cret' })).status,
        ).toBe(401);
        expect(
          (await scrape(withToken, { authorization: 'Bearer s3cret' })).status,
        ).toBe(200);
      });
    },
  );

  it('answers 404 for any other path, whatever the token state', async () => {
    expect(
      (await scrape({ NODE_ENV: 'production' }, { url: '/' })).status,
    ).toBe(404);
    expect(
      (await scrape({ NODE_ENV: 'development' }, { url: '/health' })).status,
    ).toBe(404);
  });

  it('answers 500 when rendering fails', async () => {
    const source = {
      render: jest.fn().mockRejectedValue(new Error('boom')),
      contentType: 'text/plain',
    };

    const { status } = await scrape({ NODE_ENV: 'development' }, {}, source);

    expect(status).toBe(500);
  });
});
