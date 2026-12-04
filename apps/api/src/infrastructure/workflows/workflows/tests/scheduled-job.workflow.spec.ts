import { WorkflowFailedError } from '@temporalio/client';
import { WorkflowTestHarness } from '../../testing/workflow-test-harness.util';
import { scheduledJobWorkflow } from '../scheduled-job.workflow';

jest.setTimeout(120_000);

const NAMES = ['runScheduledJob'];

describe('scheduledJobWorkflow', () => {
  const h = new WorkflowTestHarness();
  beforeAll(() => h.setup());
  afterAll(() => h.teardown());
  beforeEach(() => h.reset());

  const run = (
    job: string,
    impls: Record<string, (...args: any[]) => unknown>,
  ) =>
    h.withWorker(NAMES, impls, (taskQueue) =>
      h.env.client.workflow.execute(scheduledJobWorkflow, {
        args: [{ job }],
        workflowId: `job:${job}-test`,
        taskQueue,
      }),
    );

  it('calls the activity exactly once with the job name', async () => {
    await run('abandoned-cart-purge', {});
    const calls = h.callsOf('runScheduledJob');
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(['abandoned-cart-purge']);
    expect(h.callsOf('reportWorkflowFailure')).toEqual([]);
  });

  it('retries a transient failure and then succeeds without reporting', async () => {
    let attempts = 0;
    await run('voucher-claim-cleanup', {
      runScheduledJob: () => {
        if (++attempts < 2) throw new Error('database blip');
      },
    });
    expect(h.callsOf('runScheduledJob')).toHaveLength(2);
    expect(h.callsOf('reportWorkflowFailure')).toEqual([]);
  });

  it('reports the failure and rethrows when the activity gives up', async () => {
    await expect(
      run('vendor-weekly-summary', {
        runScheduledJob: () => {
          throw new Error('summary query failed');
        },
      }),
    ).rejects.toBeInstanceOf(WorkflowFailedError);
    expect(h.callsOf('runScheduledJob')).toHaveLength(3);
    const report = h.callsOf('reportWorkflowFailure');
    expect(report).toHaveLength(1);
    expect(report[0].args[0]).toMatchObject({
      workflowType: 'scheduledJobWorkflow',
      reason: 'summary query failed',
    });
  });
});
