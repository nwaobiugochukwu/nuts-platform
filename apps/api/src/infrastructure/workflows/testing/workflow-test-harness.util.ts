import { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';

/** One recorded activity call: its name, arguments and the (time-skipped) clock when it ran. */
export interface RecordedCall {
  name: string;
  args: unknown[];
  atMs: number;
}

type ActivityImpl = (...args: any[]) => unknown;

/**
 * Shared setup for the workflow specs: Temporal's time-skipping test server (downloaded on first
 * run), a worker over the real workflow bundle, and stub activities that record every call with the
 * clock time it happened at, so a spec can assert order and durations, not just completion.
 */
export class WorkflowTestHarness {
  env!: TestWorkflowEnvironment;
  calls: RecordedCall[] = [];
  private queueCounter = 0;

  async setup(): Promise<void> {
    this.env = await TestWorkflowEnvironment.createTimeSkipping();
  }

  async teardown(): Promise<void> {
    await this.env?.teardown();
  }

  reset(): void {
    this.calls = [];
  }

  /** Names of the recorded calls, in order. */
  names(): string[] {
    return this.calls.map((c) => c.name);
  }

  callsOf(name: string): RecordedCall[] {
    return this.calls.filter((c) => c.name === name);
  }

  /**
   * Runs `fn` while a worker serves the workflows. `impls` override the default stub (which returns
   * undefined) per activity name; every name in `names` becomes a recording stub.
   */
  async withWorker<T>(
    names: string[],
    impls: Record<string, ActivityImpl>,
    fn: (taskQueue: string) => Promise<T>,
  ): Promise<T> {
    const taskQueue = `test-${++this.queueCounter}`;
    const activities: Record<string, ActivityImpl> = {};
    for (const name of new Set([...names, 'reportWorkflowFailure'])) {
      activities[name] = async (...args: unknown[]) => {
        this.calls.push({
          name,
          args,
          atMs: await this.env.currentTimeMs(),
        });
        const impl = impls[name];
        return impl ? impl(...args) : undefined;
      };
    }
    const worker = await Worker.create({
      connection: this.env.nativeConnection,
      taskQueue,
      workflowsPath: require.resolve('../workflows/index'),
      activities,
    });
    return worker.runUntil(fn(taskQueue));
  }
}
