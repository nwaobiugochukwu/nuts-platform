import { WorkflowFailureActivities } from '../workflow-failure.activities';

describe('WorkflowFailureActivities', () => {
  it('publishes workflow.failed through the standalone outbox helper with a sanitized reason', async () => {
    const outbox = { publishStandalone: jest.fn().mockResolvedValue('e-1') };
    const activities = new WorkflowFailureActivities(outbox as never);

    await activities.reportWorkflowFailure({
      workflowType: 'accountDeletionWorkflow',
      workflowId: 'account-deletion:u-1',
      taskQueue: 'nuts-lifecycle',
      reason: 'failed for ada@example.com card 12345678901234',
    });

    expect(outbox.publishStandalone).toHaveBeenCalledWith({
      type: 'workflow.failed',
      aggregate: { type: 'workflow', id: 'account-deletion:u-1' },
      actor: { type: 'system' },
      payload: {
        workflowType: 'accountDeletionWorkflow',
        workflowId: 'account-deletion:u-1',
        taskQueue: 'nuts-lifecycle',
        reason: 'failed for [email] card [number]',
      },
    });
  });

  it('lets an outbox error reach the workflow, which treats the report as best effort', async () => {
    const outbox = {
      publishStandalone: jest.fn().mockRejectedValue(new Error('db down')),
    };
    const activities = new WorkflowFailureActivities(outbox as never);
    await expect(
      activities.reportWorkflowFailure({
        workflowType: 'w',
        workflowId: 'id',
        taskQueue: 'q',
        reason: 'x',
      }),
    ).rejects.toThrow('db down');
  });
});
