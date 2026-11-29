import { proxyActivities, sleep } from '@temporalio/workflow';

/** The activities this workflow calls; implemented in modules/announcements/activities. */
export interface AnnouncementPublishActivityContract {
  publishAnnouncement(announcementId: string): Promise<void>;
}

export interface AnnouncementPublishInput {
  announcementId: string;
  /** Unix timestamp (ms) of the scheduled publish time. */
  scheduledAtMs: number;
}

const { publishAnnouncement } =
  proxyActivities<AnnouncementPublishActivityContract>({
    // Delivery fans out to every user/vendor in batches; allow up to 15 minutes.
    startToCloseTimeout: '15 minutes',
    retry: {
      maximumAttempts: 3,
      initialInterval: '30 seconds',
      backoffCoefficient: 2,
    },
  });

/**
 * W6 — Announcement publish.
 *
 * Started when an announcement is scheduled. Sleeps until the `scheduledAt`
 * time, then claims the announcement (SCHEDULED → PUBLISHING) and delivers it.
 * The delivery is chunked and resumable, so a worker restart mid-delivery
 * re-enters and continues from where it left off.
 *
 * Workflow ID: `announcement:<announcementId>` (idempotent; re-scheduling
 * replaces the existing workflow by cancelling and restarting it).
 */
export async function announcementPublishWorkflow(
  input: AnnouncementPublishInput,
): Promise<void> {
  const delayMs = input.scheduledAtMs - Date.now();
  if (delayMs > 0) {
    await sleep(delayMs);
  }
  await publishAnnouncement(input.announcementId);
}
