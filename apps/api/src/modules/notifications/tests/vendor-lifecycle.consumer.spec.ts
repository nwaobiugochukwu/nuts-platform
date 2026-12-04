import { buildEnvelope } from '@api/infrastructure/messaging/events/event-envelope.util';
import {
  fakeProcessed,
  fakeRabbit,
} from '@api/infrastructure/messaging/rabbitmq/tests/consumer-harness-spec';
import { RABBITMQ_QUEUES } from '@api/infrastructure/messaging/rabbitmq/rabbitmq.constants';
import { VendorLifecycleConsumer } from '../consumers/vendor-lifecycle.consumer';

describe('VendorLifecycleConsumer', () => {
  let harness: ReturnType<typeof fakeRabbit>;
  let idempotency: ReturnType<typeof fakeProcessed>;
  let emails: {
    sendVendorApplicationReceivedEmail: jest.Mock;
    sendVendorApprovedEmail: jest.Mock;
  };
  let consumer: VendorLifecycleConsumer;

  const event = (type: string, payload: object, eventId = 'e-1') =>
    buildEnvelope(
      { type, aggregate: { type: 'vendor', id: 'vendor-1' }, payload },
      { eventId },
    );

  const build = (processed = idempotency.processed) => {
    consumer = new VendorLifecycleConsumer(
      harness.rabbit,
      emails as never,
      processed,
    );
    jest
      .spyOn((consumer as any).logger, 'log')
      .mockImplementation(() => undefined);
  };

  beforeEach(() => {
    harness = fakeRabbit();
    idempotency = fakeProcessed();
    emails = {
      sendVendorApplicationReceivedEmail: jest
        .fn()
        .mockResolvedValue(undefined),
      sendVendorApprovedEmail: jest.fn().mockResolvedValue(undefined),
    };
    build();
  });

  async function handle(raw: unknown) {
    await consumer.onModuleInit();
    return harness.handlerFor(RABBITMQ_QUEUES.VENDOR_LIFECYCLE)(raw);
  }

  const registered = {
    vendorId: 'vendor-1',
    email: 'shop@nuts.dev',
    storeName: 'Nuts Store',
    firstName: 'Ada',
    authProvider: 'LOCAL',
  };

  // Parity with the inline calls this replaced: vendor-auth register() and
  // AdminVendorsService.transitionStatus() (same recipient, store name and merchant name).
  it('vendor.registered sends the application-received email exactly as register() did', async () => {
    await handle(event('vendor.registered', registered));

    expect(emails.sendVendorApplicationReceivedEmail).toHaveBeenCalledWith(
      'shop@nuts.dev',
      'Nuts Store',
      'Ada',
    );
    expect(emails.sendVendorApprovedEmail).not.toHaveBeenCalled();
  });

  it('vendor.registered with no first name passes no merchant name (as before)', async () => {
    await handle(
      event('vendor.registered', { ...registered, firstName: null }),
    );

    expect(emails.sendVendorApplicationReceivedEmail).toHaveBeenCalledWith(
      'shop@nuts.dev',
      'Nuts Store',
      undefined,
    );
  });

  it('vendor.approved sends the approval email exactly as the approve transition did', async () => {
    await handle(
      event('vendor.approved', {
        vendorId: 'vendor-1',
        email: 'shop@nuts.dev',
        storeName: 'Nuts Store',
        firstName: 'Ada',
        adminId: 'admin-1',
      }),
    );

    expect(emails.sendVendorApprovedEmail).toHaveBeenCalledWith(
      'shop@nuts.dev',
      'Nuts Store',
      'Ada',
    );
    expect(emails.sendVendorApplicationReceivedEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['vendor.rejected', { vendorId: 'vendor-1' }],
    ['vendor.verified', { vendorId: 'vendor-1', adminId: 'admin-1' }],
    ['vendor.deactivated', { vendorId: 'vendor-1', by: 'ADMIN' }],
    ['vendor.reactivated', { vendorId: 'vendor-1', by: 'VENDOR' }],
  ])('%s sends nothing, as the code never did', async (type, payload) => {
    await handle(event(type, payload));

    expect(emails.sendVendorApplicationReceivedEmail).not.toHaveBeenCalled();
    expect(emails.sendVendorApprovedEmail).not.toHaveBeenCalled();
  });

  it('sends the email once for a redelivered event (skipped by event id)', async () => {
    await handle(event('vendor.registered', registered));
    build(fakeProcessed(['e-1']).processed);
    harness.consumers.length = 0;
    await handle(event('vendor.registered', registered));

    expect(emails.sendVendorApplicationReceivedEmail).toHaveBeenCalledTimes(1);
  });

  it('lets a mail failure go back to the queue for a retry', async () => {
    emails.sendVendorApprovedEmail.mockRejectedValue(new Error('smtp down'));

    await expect(
      handle(
        event('vendor.approved', {
          vendorId: 'vendor-1',
          email: 'shop@nuts.dev',
          storeName: 'Nuts Store',
          firstName: null,
        }),
      ),
    ).rejects.toThrow('smtp down');
  });

  it('rejects an event with no recipient as permanently unprocessable', async () => {
    await expect(
      handle(event('vendor.registered', { vendorId: 'vendor-1' })),
    ).rejects.toThrow(/no email/);
  });
});
