import { PATH_METADATA } from '@nestjs/common/constants';
import { ProductController } from '../controllers/product.controller';

const cacheControl = (method: keyof ProductController): string | undefined => {
  const headers = Reflect.getMetadata(
    '__headers__',
    ProductController.prototype[method],
  ) as Array<{ name: string; value: string }> | undefined;
  return headers?.find((h) => h.name === 'Cache-Control')?.value;
};

describe('ProductController public caching', () => {
  it('trending products may be reused briefly by browsers', () => {
    expect(cacheControl('getTrending')).toBe(
      'public, max-age=30, stale-while-revalidate=120',
    );
  });

  it('a product page keeps its stock figure fresh: ten seconds, then revalidate', () => {
    expect(cacheControl('findBySlug')).toBe(
      'public, max-age=10, stale-while-revalidate=30',
    );
  });
});

describe('ProductController routes', () => {
  it('has the three public product routes and no others', () => {
    // The list for search and numbered pages, the sales-ranked shelf, and one product by slug. A
    // bulk "query" route used to sit beside them with no caller; the cursor feed is GET /discover.
    const proto = ProductController.prototype as unknown as Record<
      string,
      object
    >;
    const routes = Object.getOwnPropertyNames(proto).filter(
      (name) =>
        name !== 'constructor' &&
        Reflect.hasMetadata(PATH_METADATA, proto[name]),
    );

    expect(routes.sort()).toEqual(['findAll', 'findBySlug', 'getTrending']);
  });
});
