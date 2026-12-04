import type { ProcessRole } from './process-role.config';

export interface WorkerHealthInput {
  role: ProcessRole;
  uptimeSeconds: number;
  brokerRequired: boolean;
  brokerAvailable: boolean;
  startedAt: Date;
}

export interface WorkerHealth {
  status: 'ok' | 'degraded';
  role: ProcessRole;
  uptimeSeconds: number;
  startedAt: string;
  checks: { broker: 'up' | 'down' | 'not_required' };
}

/** Pure so it can be unit-tested; the HTTP wrapper lives in events.ts. */
export function buildWorkerHealth(input: WorkerHealthInput): WorkerHealth {
  const broker = !input.brokerRequired
    ? 'not_required'
    : input.brokerAvailable
      ? 'up'
      : 'down';
  return {
    status: broker === 'down' ? 'degraded' : 'ok',
    role: input.role,
    uptimeSeconds: input.uptimeSeconds,
    startedAt: input.startedAt.toISOString(),
    checks: { broker },
  };
}
