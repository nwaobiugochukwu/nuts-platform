import type { AnnouncementPublishActivityContract } from '@api/infrastructure/workflows/workflows/announcement-publish.workflow';
import { Injectable, Logger } from '@nestjs/common';
import { AdminAnnouncementsService } from '@api/modules/announcements/services/admin-announcements.service';

@Injectable()
export class AnnouncementPublishActivities implements AnnouncementPublishActivityContract {
  private readonly logger = new Logger(AnnouncementPublishActivities.name);

  constructor(private readonly announcements: AdminAnnouncementsService) {}

  async publishAnnouncement(announcementId: string): Promise<void> {
    await this.announcements.deliverScheduled(announcementId);
    this.logger.log(`Announcement ${announcementId} delivered via Temporal.`);
  }
}
