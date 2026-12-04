import { DiscoverController } from '../controllers/discover.controller';

describe('DiscoverController', () => {
  const catalog = { findAllPublicCursor: jest.fn().mockResolvedValue({}) };
  const controller = new DiscoverController(catalog as never);

  it('passes the filters and the admin cache bypass to the catalogue', async () => {
    await controller.discover({ limit: 5, sort: 'newest' }, true);

    expect(catalog.findAllPublicCursor).toHaveBeenCalledWith({
      limit: 5,
      sort: 'newest',
      bypassCache: true,
    });
  });

  it('may be reused briefly by browsers, because it is the same for everyone', () => {
    const headers = Reflect.getMetadata(
      '__headers__',
      DiscoverController.prototype.discover,
    ) as Array<{ name: string; value: string }>;

    expect(headers).toContainEqual({
      name: 'Cache-Control',
      value: 'public, max-age=30, stale-while-revalidate=120',
    });
  });
});
