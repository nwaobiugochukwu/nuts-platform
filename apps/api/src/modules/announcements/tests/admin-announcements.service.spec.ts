import { ConflictException } from '@nestjs/common';
import { AnnouncementStatus } from '@prisma/client';
import { FakeTransactionRunner } from '@api/infrastructure/database/tests/fake-transaction-runner-spec';
import { DomainEvents } from '@api/infrastructure/messaging/events/domain-events.constants';
import { PUBLISHING_LEASE_MS } from '../constants/announcement-delivery.constants';
import { AdminAnnouncementsService } from '../services/admin-announcements.service';
import {
  fakeAnnouncementStore,
  type FakeAnnouncementRow,
} from './fake-announcement-store-spec';

const HOUR = 60 * 60 * 1000;

describe('AdminAnnouncementsService', () => {
  let runner: FakeTransactionRunner;
  let store: ReturnType<typeof fakeAnnouncementStore>;
  let service: AdminAnnouncementsService;

  const build = (initial: Partial<FakeAnnouncementRow> = {}) => {
    store = fakeAnnouncementStore(initial);
    const tx = { announcement: store.announcement };
    runner = new FakeTransactionRunner(tx);
    runner.discardOnRollback = true;
    service = new AdminAnnouncementsService(
      { announcement: store.announcement } as never,
      runner as never,
    );
    jest
      .spyOn((service as any).logger, 'log')
      .mockImplementation(() => undefined);
  };
  const types = () => runner.published.map((e) => e.type);

  describe('state changes publish their event in the same transaction', () => {
    it('createDraft publishes announcement.drafted', async () => {
      build();
      await service.createDraft(
        { title: 'T', message: 'M', audience: 'CUSTOMERS' },
        'admin-1',
      );
      expect(types()).toEqual([DomainEvents.ANNOUNCEMENT_DRAFTED]);
      expect(runner.published[0].payload).toMatchObject({
        audience: 'CUSTOMERS',
        adminId: 'admin-1',
      });
      expect(runner.published[0].actor).toEqual({
        type: 'admin',
        id: 'admin-1',
      });
    });

    it('updateDraft publishes announcement.updated', async () => {
      build();
      await service.updateDraft('a-1', { title: 'New' }, 'admin-1');
      expect(types()).toEqual([DomainEvents.ANNOUNCEMENT_UPDATED]);
    });

    it('schedule publishes announcement.scheduled with an ISO scheduledAt (the timer is the trigger consumer job)', async () => {
      build();
      const at = new Date(Date.now() + HOUR);
      await service.schedule('a-1', { scheduledAt: at.toISOString() });
      expect(types()).toEqual([DomainEvents.ANNOUNCEMENT_SCHEDULED]);
      expect(runner.published[0].payload).toMatchObject({
        scheduledAt: at.toISOString(),
      });
    });

    it('scheduling an already scheduled row publishes announcement.rescheduled with the previous time', async () => {
      const before = new Date(Date.now() + HOUR);
      build({ status: AnnouncementStatus.SCHEDULED, scheduledAt: before });
      const at = new Date(Date.now() + 2 * HOUR);
      await service.schedule('a-1', { scheduledAt: at.toISOString() });
      expect(types()).toEqual([DomainEvents.ANNOUNCEMENT_RESCHEDULED]);
      expect(runner.published[0].payload).toMatchObject({
        scheduledAt: at.toISOString(),
        previousScheduledAt: before.toISOString(),
      });
    });

    it('archive publishes announcement.archived with the previous status', async () => {
      build({ status: AnnouncementStatus.PUBLISHED });
      await service.archive('a-1', 'admin-1');
      expect(types()).toEqual([DomainEvents.ANNOUNCEMENT_ARCHIVED]);
      expect(runner.published[0].payload).toMatchObject({
        previousStatus: 'PUBLISHED',
      });
      expect(store.row.status).toBe(AnnouncementStatus.ARCHIVED);
    });

    it('a rolled-back change publishes nothing', async () => {
      build({ status: AnnouncementStatus.SCHEDULED });
      store.announcement.updateMany.mockResolvedValueOnce({ count: 0 });
      await expect(
        service.schedule('a-1', {
          scheduledAt: new Date(Date.now() + HOUR).toISOString(),
        }),
      ).rejects.toThrow(ConflictException);
      expect(runner.published).toEqual([]);
    });
  });

  describe('deliverScheduled (the Temporal activity entry point)', () => {
    it('REGRESSION: a due scheduled announcement is claimed and announcement.published is published', async () => {
      build({
        status: AnnouncementStatus.SCHEDULED,
        scheduledAt: new Date(Date.now() - 1000),
      });
      await service.deliverScheduled('a-1');
      expect(store.row.status).toBe(AnnouncementStatus.PUBLISHING);
      expect(store.row.processingAt).toBeInstanceOf(Date);
      expect(types()).toEqual([DomainEvents.ANNOUNCEMENT_PUBLISHED]);
      expect(runner.published[0].payload).toMatchObject({
        announcementId: 'a-1',
        trigger: 'scheduled',
      });
    });

    it('a second concurrent claim is a no-op (only one event)', async () => {
      build({
        status: AnnouncementStatus.SCHEDULED,
        scheduledAt: new Date(Date.now() - 1000),
      });
      await Promise.all([
        service.deliverScheduled('a-1'),
        service.deliverScheduled('a-1'),
      ]);
      expect(types()).toEqual([DomainEvents.ANNOUNCEMENT_PUBLISHED]);
    });

    it.each([
      AnnouncementStatus.PUBLISHED,
      AnnouncementStatus.ARCHIVED,
      AnnouncementStatus.DRAFT,
    ])('is a safe no-op when the row is %s', async (status) => {
      build({ status, scheduledAt: new Date(Date.now() - 1000) });
      await service.deliverScheduled('a-1');
      expect(runner.published).toEqual([]);
      expect(store.row.status).toBe(status);
    });

    it('does nothing for a scheduled row that is not due yet', async () => {
      build({
        status: AnnouncementStatus.SCHEDULED,
        scheduledAt: new Date(Date.now() + HOUR),
      });
      await service.deliverScheduled('a-1');
      expect(runner.published).toEqual([]);
      expect(store.row.status).toBe(AnnouncementStatus.SCHEDULED);
    });

    it('does nothing when the row has a live PUBLISHING lease', async () => {
      build({
        status: AnnouncementStatus.PUBLISHING,
        processingAt: new Date(),
      });
      await service.deliverScheduled('a-1');
      expect(runner.published).toEqual([]);
    });

    it('re-publishes a PUBLISHING row whose lease expired so a retry recovers it', async () => {
      const stale = new Date(Date.now() - PUBLISHING_LEASE_MS - 60_000);
      build({ status: AnnouncementStatus.PUBLISHING, processingAt: stale });
      await service.deliverScheduled('a-1');
      expect(types()).toEqual([DomainEvents.ANNOUNCEMENT_PUBLISHED]);
      expect(runner.published[0].payload).toMatchObject({
        trigger: 'recovery',
      });
      expect(store.row.processingAt!.getTime()).toBeGreaterThan(
        stale.getTime(),
      );
      // The lease moved forward, so an immediate second recovery is a no-op.
      await service.deliverScheduled('a-1');
      expect(runner.published).toHaveLength(1);
    });

    it('lets errors reach Temporal so it retries (nothing is swallowed into FAILED)', async () => {
      build({
        status: AnnouncementStatus.SCHEDULED,
        scheduledAt: new Date(Date.now() - 1000),
      });
      store.announcement.updateMany.mockRejectedValueOnce(new Error('db down'));
      await expect(service.deliverScheduled('a-1')).rejects.toThrow('db down');
      expect(store.row.status).toBe(AnnouncementStatus.SCHEDULED);
    });
  });

  describe('markDeliveryFailed (the workflow gave up)', () => {
    it.each([AnnouncementStatus.SCHEDULED, AnnouncementStatus.PUBLISHING])(
      'moves a %s row to FAILED with a sanitized reason and publishes announcement.failed in one transaction',
      async (status) => {
        build({ status });
        const result = await service.markDeliveryFailed(
          'a-1',
          'boom for ada@example.com',
        );
        expect(result).toBe(true);
        expect(store.row.status).toBe(AnnouncementStatus.FAILED);
        expect(store.row.lastError).toBe('boom for [email]');
        expect(runner.runs).toEqual(['announcement.workflow-fail']);
        expect(runner.published).toHaveLength(1);
        expect(runner.published[0]).toMatchObject({
          type: DomainEvents.ANNOUNCEMENT_FAILED,
          actor: { type: 'system' },
          payload: {
            announcementId: 'a-1',
            audience: 'CUSTOMERS',
            reason: 'boom for [email]',
          },
        });
      },
    );

    it.each([
      AnnouncementStatus.PUBLISHED,
      AnnouncementStatus.ARCHIVED,
      AnnouncementStatus.FAILED,
      AnnouncementStatus.DRAFT,
    ])('leaves a %s row alone and publishes nothing', async (status) => {
      build({ status });
      expect(await service.markDeliveryFailed('a-1', 'x')).toBe(false);
      expect(store.row.status).toBe(status);
      expect(runner.published).toEqual([]);
    });
  });

  describe('publishNow', () => {
    it.each([AnnouncementStatus.DRAFT, AnnouncementStatus.SCHEDULED])(
      'claims a %s row and publishes announcement.published in one transaction',
      async (status) => {
        build({ status });
        const result = await service.publishNow('a-1', 'admin-1');
        expect(result.status).toBe(AnnouncementStatus.PUBLISHING);
        expect(runner.runs).toEqual(['announcement.publish-now']);
        expect(runner.published).toHaveLength(1);
        expect(runner.published[0]).toMatchObject({
          type: DomainEvents.ANNOUNCEMENT_PUBLISHED,
          actor: { type: 'admin', id: 'admin-1' },
          payload: { trigger: 'manual' },
        });
      },
    );

    it('a repeated click on a live PUBLISHING row publishes nothing more', async () => {
      build({ status: AnnouncementStatus.DRAFT });
      await service.publishNow('a-1');
      await service.publishNow('a-1');
      expect(runner.published).toHaveLength(1);
    });

    it('re-publishes when the existing PUBLISHING lease is stale', async () => {
      build({
        status: AnnouncementStatus.PUBLISHING,
        processingAt: new Date(Date.now() - PUBLISHING_LEASE_MS - 1000),
      });
      await service.publishNow('a-1');
      expect(runner.published[0].payload).toMatchObject({
        trigger: 'recovery',
      });
    });

    it('refuses a published or archived announcement', async () => {
      build({ status: AnnouncementStatus.PUBLISHED });
      await expect(service.publishNow('a-1')).rejects.toThrow(
        ConflictException,
      );
      expect(runner.published).toEqual([]);
    });
  });
});
