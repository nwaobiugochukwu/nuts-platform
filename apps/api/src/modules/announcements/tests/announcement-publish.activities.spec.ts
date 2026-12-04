import { AnnouncementPublishActivities } from '../activities/announcement-publish.activities';

describe('AnnouncementPublishActivities', () => {
  const build = () => {
    const service = {
      deliverScheduled: jest.fn().mockResolvedValue(undefined),
      markDeliveryFailed: jest.fn().mockResolvedValue(true),
    };
    const activities = new AnnouncementPublishActivities(service as never);
    jest
      .spyOn((activities as any).logger, 'log')
      .mockImplementation(() => undefined);
    jest
      .spyOn((activities as any).logger, 'error')
      .mockImplementation(() => undefined);
    return { service, activities };
  };

  it('publishAnnouncement delegates to deliverScheduled', async () => {
    const { service, activities } = build();
    await activities.publishAnnouncement('a-1');
    expect(service.deliverScheduled).toHaveBeenCalledWith('a-1');
  });

  it('markAnnouncementFailed marks the row FAILED through the service', async () => {
    const { service, activities } = build();
    await activities.markAnnouncementFailed('a-1', 'gave up');
    expect(service.markDeliveryFailed).toHaveBeenCalledWith('a-1', 'gave up');
  });
});
