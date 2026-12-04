import { WorkflowFailedError } from '@temporalio/client';
import { WorkflowTestHarness } from '../../testing/workflow-test-harness.util';
import {
  accountDeletionWorkflow,
  accountReactivatedSignal,
} from '../account-deletion.workflow';

jest.setTimeout(120_000);

const DAY = 24 * 60 * 60 * 1000;
const GRACE = 60 * DAY;
const NAMES = ['isAccountDeactivated', 'deleteUserAccount'];

describe('accountDeletionWorkflow', () => {
  const h = new WorkflowTestHarness();
  beforeAll(() => h.setup());
  afterAll(() => h.teardown());
  beforeEach(() => h.reset());

  const input = (userId: string) => ({
    args: [{ userId, gracePeriodMs: GRACE }] as const,
    workflowId: `account-deletion:${userId}`,
  });

  it('waits out the grace period, confirms the account is deactivated, then deletes it', async () => {
    let startedAt = 0;
    await h.withWorker(
      NAMES,
      { isAccountDeactivated: () => true },
      async (taskQueue) => {
        startedAt = await h.env.currentTimeMs();
        await h.env.client.workflow.execute(accountDeletionWorkflow, {
          ...input('u-1'),
          taskQueue,
        });
      },
    );
    expect(h.names()).toEqual(['isAccountDeactivated', 'deleteUserAccount']);
    expect(h.calls[0].args).toEqual(['u-1']);
    expect(h.calls[1].args).toEqual(['u-1']);
    expect(h.calls[0].atMs - startedAt).toBeGreaterThanOrEqual(GRACE);
    expect(h.calls[0].atMs - startedAt).toBeLessThan(GRACE + 60_000);
  });

  it('accountReactivated before the deadline cancels the deletion', async () => {
    await h.withWorker(
      NAMES,
      { isAccountDeactivated: () => true },
      async (taskQueue) => {
        const handle = await h.env.client.workflow.start(
          accountDeletionWorkflow,
          { ...input('u-2'), taskQueue },
        );
        await h.env.sleep(30 * DAY);
        await handle.signal(accountReactivatedSignal);
        await handle.result();
        await h.env.sleep(2 * GRACE); // well past the old deadline
      },
    );
    expect(h.calls).toEqual([]);
  });

  it('does not delete when the account is no longer deactivated at the deadline', async () => {
    await h.withWorker(
      NAMES,
      { isAccountDeactivated: () => false },
      (taskQueue) =>
        h.env.client.workflow.execute(accountDeletionWorkflow, {
          ...input('u-3'),
          taskQueue,
        }),
    );
    expect(h.names()).toEqual(['isAccountDeactivated']);
  });

  it('reports the failure and fails the workflow when the delete gives up', async () => {
    await h.withWorker(
      NAMES,
      {
        isAccountDeactivated: () => true,
        deleteUserAccount: () => {
          throw new Error('foreign key violation');
        },
      },
      async (taskQueue) => {
        await expect(
          h.env.client.workflow.execute(accountDeletionWorkflow, {
            ...input('u-4'),
            taskQueue,
          }),
        ).rejects.toBeInstanceOf(WorkflowFailedError);
      },
    );
    expect(h.callsOf('deleteUserAccount')).toHaveLength(3);
    const report = h.callsOf('reportWorkflowFailure');
    expect(report).toHaveLength(1);
    expect(report[0].args[0]).toMatchObject({
      workflowType: 'accountDeletionWorkflow',
      workflowId: 'account-deletion:u-4',
      reason: 'foreign key violation',
    });
  });
});
