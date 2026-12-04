import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import {
  Client,
  Connection,
  WorkflowExecutionAlreadyStartedError,
  WorkflowNotFoundError,
} from '@temporalio/client';
import { currentRequestId } from '@api/common/request-context/request-context.util';
import { readWorkflowConfig, type WorkflowConfig } from './workflow.config';

export interface StartWorkflowInput {
  /** The workflow function name exported from workflows/index.ts. */
  workflowType: string;
  /**
   * Business key, e.g. `order-payment:<orderId>`. Using the same id twice never
   * starts a second run, which makes every start idempotent.
   */
  workflowId: string;
  taskQueue: string;
  args?: unknown[];
  /**
   * What a closed run with the same id does to a new start. `REJECT_DUPLICATE` makes a redelivered
   * start a no-op even after the run finished; `ALLOW_DUPLICATE` (Temporal's default) lets a new run
   * start once the old one is closed, which is what a timer that is replaced or repeated needs.
   */
  idReusePolicy?: WorkflowIdReusePolicyName;
}

export type WorkflowIdReusePolicyName =
  | 'ALLOW_DUPLICATE'
  | 'ALLOW_DUPLICATE_FAILED_ONLY'
  | 'REJECT_DUPLICATE';

export interface StartWorkflowResult {
  /** False when a run with this id already exists (a no-op). */
  started: boolean;
  workflowId: string;
  runId?: string;
  reason?: 'already_started';
}

/**
 * Thin wrapper over the Temporal client: lazy connection, idempotent starts and
 * signal-with-start (so a signal that arrives before the workflow exists is not
 * lost, for example a payment webhook racing order creation).
 *
 * Temporal is required. There is no disabled mode: if the connection fails, every call throws, so
 * the trigger consumer that called it fails the message and the queue retries it.
 */
@Injectable()
export class WorkflowClientService implements OnModuleDestroy {
  private readonly logger = new Logger(WorkflowClientService.name);
  private readonly config: WorkflowConfig = readWorkflowConfig();
  private connection: Connection | null = null;
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;

  async startWorkflow(input: StartWorkflowInput): Promise<StartWorkflowResult> {
    const client = await this.getClient();
    try {
      const handle = await client.workflow.start(input.workflowType, {
        workflowId: input.workflowId,
        taskQueue: input.taskQueue,
        args: input.args ?? [],
        workflowIdReusePolicy: input.idReusePolicy,
        // Visible in the Temporal UI, so a workflow can be traced to its request.
        memo: currentRequestId()
          ? { requestId: currentRequestId() }
          : undefined,
      });
      return {
        started: true,
        workflowId: handle.workflowId,
        runId: handle.firstExecutionRunId,
      };
    } catch (error) {
      if (error instanceof WorkflowExecutionAlreadyStartedError) {
        return {
          started: false,
          workflowId: input.workflowId,
          reason: 'already_started',
        };
      }
      throw error;
    }
  }

  /**
   * Signals the workflow, starting it first if it is not running. Returns false only when a closed run
   * with this id exists and `idReusePolicy` forbids a new one (`REJECT_DUPLICATE`): the workflow is over,
   * so the signal has nothing left to do.
   */
  async signalWithStart(
    input: StartWorkflowInput & { signal: string; signalArgs?: unknown[] },
  ): Promise<boolean> {
    const client = await this.getClient();
    try {
      await client.workflow.signalWithStart(input.workflowType, {
        workflowId: input.workflowId,
        taskQueue: input.taskQueue,
        args: input.args ?? [],
        workflowIdReusePolicy: input.idReusePolicy,
        signal: input.signal,
        signalArgs: input.signalArgs ?? [],
      });
      return true;
    } catch (error) {
      if (error instanceof WorkflowExecutionAlreadyStartedError) return false;
      throw error;
    }
  }

  /**
   * Signals a running workflow. Returns false when there is no running workflow with this id (it
   * never started, or it already finished), which is a normal outcome: the signal had nothing left
   * to do. Any other failure, including an unreachable Temporal, is thrown.
   */
  async signal(
    workflowId: string,
    signalName: string,
    ...args: unknown[]
  ): Promise<boolean> {
    const client = await this.getClient();
    try {
      await client.workflow.getHandle(workflowId).signal(signalName, ...args);
      return true;
    } catch (error) {
      if (error instanceof WorkflowNotFoundError) return false;
      throw error;
    }
  }

  /**
   * Terminates the running workflow with this id. Returns false when none is running (not found or
   * already closed), which is fine for a caller that only wants it gone.
   */
  async terminate(workflowId: string, reason: string): Promise<boolean> {
    const client = await this.getClient();
    try {
      await client.workflow.getHandle(workflowId).terminate(reason);
      return true;
    } catch (error) {
      if (error instanceof WorkflowNotFoundError) return false;
      throw error;
    }
  }

  async describe(
    workflowId: string,
  ): Promise<{ status: string; runId: string }> {
    const client = await this.getClient();
    const description = await client.workflow.getHandle(workflowId).describe();
    return { status: description.status.name, runId: description.runId };
  }

  /** The schedule client, for registering Temporal Schedules (bootstrap/utils/schedule-registration.util.ts). */
  async scheduleClient(): Promise<Client['schedule']> {
    return (await this.getClient()).schedule;
  }

  private getClient(): Promise<Client> {
    if (this.client) return Promise.resolve(this.client);
    this.connecting ??= this.connect().catch((error: unknown) => {
      // Allow a later call to retry instead of caching the failure.
      this.connecting = null;
      throw error;
    });
    return this.connecting;
  }

  private async connect(): Promise<Client> {
    this.connection = await Connection.connect({
      address: this.config.address,
      tls: this.config.tls ? {} : undefined,
      apiKey: this.config.apiKey,
    });
    this.client = new Client({
      connection: this.connection,
      namespace: this.config.namespace,
    });
    this.logger.log(
      `Connected to Temporal ${this.config.address} (namespace ${this.config.namespace}).`,
    );
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    await this.connection?.close();
    this.connection = null;
    this.client = null;
    this.connecting = null;
  }
}
