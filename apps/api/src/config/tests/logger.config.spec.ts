import { runWithRequestId } from '@api/common/request-context/request-context.util';
import { logProgram, pinoLoggerConfig } from '../logger.config';

describe('logProgram', () => {
  it('names the program, preferring LOG_PROGRAM, then PROCESS_ROLE, then all', () => {
    expect(
      logProgram({
        LOG_PROGRAM: 'workflows',
        PROCESS_ROLE: 'all',
      }),
    ).toBe('workflows');
    expect(logProgram({ PROCESS_ROLE: 'Events' })).toBe('events');
    expect(logProgram({})).toBe('all');
  });
});

describe('pinoLoggerConfig mixin', () => {
  const mixin = () =>
    (
      pinoLoggerConfig().pinoHttp as { mixin: () => Record<string, unknown> }
    ).mixin();

  it('adds the program to every line', () => {
    expect(mixin()).toEqual({ program: logProgram() });
  });

  it('adds the request id too while a request is being handled', () => {
    expect(runWithRequestId('req-log-mixin-1', mixin)).toEqual({
      program: logProgram(),
      requestId: 'req-log-mixin-1',
    });
  });
});

describe('log redaction', () => {
  const redactedPaths = () => {
    const http = pinoLoggerConfig().pinoHttp as {
      redact: { paths: string[]; remove: boolean };
    };
    return http.redact;
  };

  it('removes credentials, tokens and one-time codes from request logs', () => {
    const { paths, remove } = redactedPaths();
    expect(remove).toBe(true);
    expect(paths).toEqual(
      expect.arrayContaining([
        'req.headers.authorization',
        'req.headers.cookie',
        'req.body.password',
        'req.body.refreshToken',
        'req.body.otp',
      ]),
    );
  });

  it('removes the personal data a request body can carry', () => {
    expect(redactedPaths().paths).toEqual(
      expect.arrayContaining([
        'req.body.email',
        'req.body.phone',
        'req.body.fullName',
        'req.body.street',
        'req.body.shippingAddress',
      ]),
    );
  });
});
