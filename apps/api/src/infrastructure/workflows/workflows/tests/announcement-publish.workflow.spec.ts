import { WorkflowFailedError } from '@temporalio/client';
import { WorkflowTestHarness } from '../../testing/workflow-test-harness.util';
import { announcementPublishWorkflow } from '../announcement-publish.workflow';

jest.setTimeout(120_000);

const HOUR = 60 * 60 * 1000;
const NAMES = ['publishAnnouncement', 'markAnnouncementFailed'];

describe('announcementPublishWorkflow', () => {
  const h = new WorkflowTestHarness();
  beforeAll(() => h.setup());
  afterAll(() => h.teardown());
  beforeEach(() => h.reset());

  const run = (
    id: string,
    scheduledAtMs: number,
    impls: Record<string, (...args: any[]) => unknown> = {},
  ) =>
    h.withWorker(NAMES, impls, (taskQueue) =>
      h.env.client.workflow.execute(announcementPublishWorkflow, {
        args: [{ announcementId: id, scheduledAtMs }],
        workflowId: `announcement:${id}`,
        taskQueue,
      }),
    );

  it('waits until scheduledAt and then publishes exactly once', async () => {
    const scheduledAt = (await h.env.currentTimeMs()) + 3 * HOUR;
    await run('an-1', scheduledAt);

    const publishes = h.callsOf('publishAnnouncement');
    expect(publishes).toHaveLength(1);
    expect(publishes[0].args).toEqual(['an-1']);
    expect(publishes[0].atMs).toBeGreaterThanOrEqual(scheduledAt);
    expect(publishes[0].atMs - scheduledAt).toBeLessThan(60_000);
    expect(h.names()).toEqual(['publishAnnouncement']);
  });

  it('a scheduledAt in the past publishes immediately, without waiting', async () => {
    const now = await h.env.currentTimeMs();
    await run('an-2', now - HOUR);

    const publishes = h.callsOf('publishAnnouncement');
    expect(publishes).toHaveLength(1);
    expect(publishes[0].atMs - now).toBeLessThan(60_000);
  });

  it('marks the announcement FAILED, reports, and fails the workflow when publishing gives up', async () => {
    const now = await h.env.currentTimeMs();
    await expect(
      run('an-3', now - 1000, {
        publishAnnouncement: () => {
          throw new Error('delivery broke');
        },
      }),
    ).rejects.toBeInstanceOf(WorkflowFailedError);

    expect(h.callsOf('publishAnnouncement')).toHaveLength(3);
    const failed = h.callsOf('markAnnouncementFailed');
    expect(failed).toHaveLength(1);
    expect(failed[0].args).toEqual(['an-3', 'delivery broke']);
    const report = h.callsOf('reportWorkflowFailure');
    expect(report).toHaveLength(1);
    expect(report[0].args[0]).toMatchObject({
      workflowType: 'announcementPublishWorkflow',
      workflowId: 'announcement:an-3',
    });
    // Order: all publish attempts, then the FAILED mark, then the report.
    expect(h.names().slice(3)).toEqual([
      'markAnnouncementFailed',
      'reportWorkflowFailure',
    ]);
  });

  it('still reports and fails with the original error when marking FAILED also fails', async () => {
    const now = await h.env.currentTimeMs();
    await expect(
      run('an-4', now - 1000, {
        publishAnnouncement: () => {
          throw new Error('delivery broke');
        },
        markAnnouncementFailed: () => {
          throw new Error('mark broke');
        },
      }),
    ).rejects.toBeInstanceOf(WorkflowFailedError);
    expect(h.callsOf('reportWorkflowFailure')).toHaveLength(1);
    expect(h.callsOf('reportWorkflowFailure')[0].args[0]).toMatchObject({
      reason: 'delivery broke',
    });
  });
});
