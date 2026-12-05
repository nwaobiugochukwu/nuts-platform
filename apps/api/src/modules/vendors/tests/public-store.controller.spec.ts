import { PublicStoreController } from '../controllers/public-store.controller';

const cacheControl = (
  method: keyof PublicStoreController,
): string | undefined => {
  const headers = Reflect.getMetadata(
    '__headers__',
    PublicStoreController.prototype[method],
  ) as Array<{ name: string; value: string }> | undefined;
  return headers?.find((h) => h.name === 'Cache-Control')?.value;
};

describe('PublicStoreController public caching', () => {
  const short = 'public, max-age=30, stale-while-revalidate=120';

  it.each(['findAllVendors', 'findStoreBySlug', 'findStoreProducts'] as const)(
    '%s may be reused briefly by browsers, because it is the same for everyone',
    (method) => {
      expect(cacheControl(method)).toBe(short);
    },
  );

  it('the featured stores change rarely, so they may be kept for a minute', () => {
    expect(cacheControl('findFeaturedVendors')).toBe(
      'public, max-age=60, stale-while-revalidate=300',
    );
  });

  it('the follower count is not cached by the browser: it changes the moment someone follows', () => {
    expect(cacheControl('followerCount')).toBeUndefined();
  });
});
