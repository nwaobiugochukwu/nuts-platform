import {
  WorkflowExecutionAlreadyStartedError,
  WorkflowNotFoundError,
} from '@temporalio/client';
import { WorkflowClientService } from '../workflow-client.service';

const start = jest.fn();
const signalWithStart = jest.fn();
const signal = jest.fn();
const terminate = jest.fn();
const close = jest.fn().mockResolvedValue(undefined);
const connect = jest.fn();

jest.mock('@temporalio/client', () => {
  const actual = jest.requireActual('@temporalio/client');
  return {
    ...actual,
    Connection: { connect: (...args: unknown[]) => connect(...args) },
    Client: jest.fn().mockImplementation(() => ({
      workflow: {
        start,
        signalWithStart,
        getHandle: () => ({ signal, terminate, describe: jest.fn() }),
      },
    })),
  };
});

const input = {
  workflowType: 'sampleDelayedEchoWorkflow',
  workflowId: 'sample:1',
  taskQueue: 'nuts-default',
  args: [{ message: 'hi', delayMs: 1 }],
};

describe('WorkflowClientService', () => {
  const original = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    connect.mockResolvedValue({ close });
    start.mockResolvedValue({
      workflowId: 'sample:1',
      firstExecutionRunId: 'run-1',
    });
  });

  afterEach(() => {
    process.env = { ...original };
  });

  it('starts a workflow with the business key as its id', async () => {
    const service = new WorkflowClientService();
    const result = await service.startWorkflow(input);
    expect(result).toEqual({
      started: true,
      workflowId: 'sample:1',
      runId: 'run-1',
    });
    expect(start).toHaveBeenCalledWith('sampleDelayedEchoWorkflow', {
      workflowId: 'sample:1',
      taskQueue: 'nuts-default',
      args: input.args,
      workflowIdReusePolicy: undefined,
    });
  });

  it('treats an already-started workflow as a successful no-op', async () => {
    start.mockRejectedValue(
      new WorkflowExecutionAlreadyStartedError(
        'exists',
        'sample:1',
        'sampleDelayedEchoWorkflow',
      ),
    );
    const result = await new WorkflowClientService().startWorkflow(input);
    expect(result).toMatchObject({ started: false, reason: 'already_started' });
  });

  it('lets other start errors through', async () => {
    start.mockRejectedValue(new Error('unavailable'));
    await expect(
      new WorkflowClientService().startWorkflow(input),
    ).rejects.toThrow('unavailable');
  });

  it('connects once and reuses the connection', async () => {
    const service = new WorkflowClientService();
    await service.startWorkflow(input);
    await service.startWorkflow({ ...input, workflowId: 'sample:2' });
    expect(connect).toHaveBeenCalledTimes(1);
    await service.onModuleDestroy();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('retries the connection after a failure instead of caching it', async () => {
    connect
      .mockRejectedValueOnce(new Error('refused'))
      .mockResolvedValue({ close });
    const service = new WorkflowClientService();
    await expect(service.startWorkflow(input)).rejects.toThrow('refused');
    await expect(service.startWorkflow(input)).resolves.toMatchObject({
      started: true,
    });
  });

  it('signals with start so an early signal is not lost', async () => {
    await new WorkflowClientService().signalWithStart({
      ...input,
      signal: 'paymentConfirmed',
      signalArgs: [{ ref: 'r1' }],
    });
    expect(signalWithStart).toHaveBeenCalledWith(
      'sampleDelayedEchoWorkflow',
      expect.objectContaining({
        signal: 'paymentConfirmed',
        signalArgs: [{ ref: 'r1' }],
      }),
    );
  });

  it('passes the id reuse policy to start and signal-with-start', async () => {
    const service = new WorkflowClientService();
    await service.startWorkflow({
      ...input,
      idReusePolicy: 'REJECT_DUPLICATE',
    });
    expect(start).toHaveBeenCalledWith(
      'sampleDelayedEchoWorkflow',
      expect.objectContaining({ workflowIdReusePolicy: 'REJECT_DUPLICATE' }),
    );
    await service.signalWithStart({
      ...input,
      idReusePolicy: 'ALLOW_DUPLICATE',
      signal: 'x',
    });
    expect(signalWithStart).toHaveBeenCalledWith(
      'sampleDelayedEchoWorkflow',
      expect.objectContaining({ workflowIdReusePolicy: 'ALLOW_DUPLICATE' }),
    );
  });

  it('throws when Temporal cannot be reached, so the caller can retry', async () => {
    connect.mockRejectedValue(new Error('connect ECONNREFUSED'));
    const service = new WorkflowClientService();
    await expect(service.startWorkflow(input)).rejects.toThrow('ECONNREFUSED');
    await expect(service.signal('sample:1', 'x')).rejects.toThrow(
      'ECONNREFUSED',
    );
    await expect(service.terminate('sample:1', 'r')).rejects.toThrow(
      'ECONNREFUSED',
    );
    await expect(
      service.signalWithStart({ ...input, signal: 'x' }),
    ).rejects.toThrow('ECONNREFUSED');
  });

  describe('signal', () => {
    it('returns true when the workflow was signalled', async () => {
      signal.mockResolvedValue(undefined);
      await expect(
        new WorkflowClientService().signal('sample:1', 'orderPaid', 1),
      ).resolves.toBe(true);
      expect(signal).toHaveBeenCalledWith('orderPaid', 1);
    });

    it('returns false when no such workflow is running', async () => {
      signal.mockRejectedValue(
        new WorkflowNotFoundError('gone', 'sample:1', undefined),
      );
      await expect(
        new WorkflowClientService().signal('sample:1', 'orderPaid'),
      ).resolves.toBe(false);
    });

    it('lets other failures through', async () => {
      signal.mockRejectedValue(new Error('unavailable'));
      await expect(
        new WorkflowClientService().signal('sample:1', 'orderPaid'),
      ).rejects.toThrow('unavailable');
    });
  });

  describe('terminate', () => {
    it('terminates the run and returns true', async () => {
      terminate.mockResolvedValue({});
      await expect(
        new WorkflowClientService().terminate('announcement:1', 'rescheduled'),
      ).resolves.toBe(true);
      expect(terminate).toHaveBeenCalledWith('rescheduled');
    });

    it('returns false when nothing is running with that id', async () => {
      terminate.mockRejectedValue(
        new WorkflowNotFoundError('gone', 'announcement:1', undefined),
      );
      await expect(
        new WorkflowClientService().terminate('announcement:1', 'r'),
      ).resolves.toBe(false);
    });

    it('lets other failures through', async () => {
      terminate.mockRejectedValue(new Error('unavailable'));
      await expect(
        new WorkflowClientService().terminate('announcement:1', 'r'),
      ).rejects.toThrow('unavailable');
    });
  });

  it('signal-with-start returns false when the closed run may not be replaced', async () => {
    signalWithStart.mockRejectedValue(
      new WorkflowExecutionAlreadyStartedError(
        'closed',
        'sample:1',
        'sampleDelayedEchoWorkflow',
      ),
    );
    await expect(
      new WorkflowClientService().signalWithStart({
        ...input,
        idReusePolicy: 'REJECT_DUPLICATE',
        signal: 'x',
      }),
    ).resolves.toBe(false);
  });
});
