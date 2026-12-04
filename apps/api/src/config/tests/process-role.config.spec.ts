import {
  currentProcessRole,
  parseProcessRole,
  portFor,
} from '../process-role.config';

describe('process role', () => {
  it('defaults to running everything', () => {
    expect(parseProcessRole(undefined)).toBe('all');
    expect(parseProcessRole('  ')).toBe('all');
  });

  it('is case-insensitive and rejects unknown roles', () => {
    expect(parseProcessRole('Events')).toBe('events');
    expect(() => parseProcessRole('scheduler')).toThrow(/Invalid PROCESS_ROLE/);
  });

  it('reads the role from the environment', () => {
    expect(currentProcessRole({ PROCESS_ROLE: 'workflows' })).toBe('workflows');
  });
});

describe('portFor', () => {
  const env = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv;

  it('gives events and workflows their own health ports by default', () => {
    expect(portFor('health', 'events', env({}))).toBe(3002);
    expect(portFor('health', 'workflows', env({}))).toBe(3004);
    expect(portFor('health', 'api', env({}))).toBeNull();
  });

  it('turns metrics on by default only in development', () => {
    expect(portFor('metrics', 'api', env({ NODE_ENV: 'development' }))).toBe(
      9464,
    );
    expect(portFor('metrics', 'events', env({ NODE_ENV: 'development' }))).toBe(
      9465,
    );
    expect(
      portFor('metrics', 'workflows', env({ NODE_ENV: 'development' })),
    ).toBe(9467);
    expect(
      portFor('metrics', 'api', env({ NODE_ENV: 'production' })),
    ).toBeNull();
    expect(portFor('metrics', 'api', env({}))).toBeNull();
  });

  it('lets one env file give each program its own port', () => {
    const shared = env({
      EVENTS_HEALTH_PORT: '4002',
      WORKFLOWS_HEALTH_PORT: '4004',
    });
    expect(portFor('health', 'events', shared)).toBe(4002);
    expect(portFor('health', 'workflows', shared)).toBe(4004);
  });

  it('uses the plain {KIND}_PORT for a single deployed service, below the per-program value', () => {
    expect(portFor('health', 'events', env({ HEALTH_PORT: '8080' }))).toBe(
      8080,
    );
    expect(
      portFor(
        'health',
        'events',
        env({ HEALTH_PORT: '8080', EVENTS_HEALTH_PORT: '4002' }),
      ),
    ).toBe(4002);
    expect(portFor('metrics', 'api', env({ METRICS_PORT: '9100' }))).toBe(9100);
  });

  it('lets a staging service switch metrics on without NODE_ENV=development', () => {
    expect(
      portFor(
        'metrics',
        'events',
        env({ NODE_ENV: 'production', METRICS_PORT: '9100' }),
      ),
    ).toBe(9100);
  });

  it('treats the all program like the api for per-program keys', () => {
    expect(portFor('metrics', 'all', env({ API_METRICS_PORT: '9777' }))).toBe(
      9777,
    );
    expect(
      portFor(
        'metrics',
        'all',
        env({ ALL_METRICS_PORT: '9888', API_METRICS_PORT: '9777' }),
      ),
    ).toBe(9888);
  });

  it('names the variable when a port is invalid', () => {
    expect(() =>
      portFor('health', 'events', env({ EVENTS_HEALTH_PORT: 'abc' })),
    ).toThrow(/EVENTS_HEALTH_PORT/);
    expect(() =>
      portFor('metrics', 'api', env({ METRICS_PORT: '70000' })),
    ).toThrow(/METRICS_PORT/);
  });

  it('ignores blank values', () => {
    expect(
      portFor(
        'health',
        'events',
        env({ EVENTS_HEALTH_PORT: '  ', HEALTH_PORT: '' }),
      ),
    ).toBe(3002);
  });
});
