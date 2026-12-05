import { RelatedProductsService } from '../services/related-products.service';

const row = (id: string, categoryId = 'c1', vendorId = 'v1') => ({
  id,
  name: `Product ${id}`,
  description: 'A good product',
  categoryId,
  vendorId,
  createdAt: new Date('2026-11-01T00:00:00Z'),
  category: { name: 'Snacks' },
});

describe('RelatedProductsService', () => {
  let prisma: {
    product: { findFirst: jest.Mock; findMany: jest.Mock };
    category: { findMany: jest.Mock };
  };
  let affinity: { relatedTo: jest.Mock };
  let products: { findPublicCardsByIds: jest.Mock };
  let cache: { wrap: jest.Mock };
  let service: RelatedProductsService;

  beforeEach(() => {
    prisma = {
      product: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'p1',
          categoryId: 'c1',
          vendorId: 'v1',
          category: { parentId: null },
        }),
        findMany: jest.fn().mockResolvedValue([row('a'), row('b')]),
      },
      category: { findMany: jest.fn().mockResolvedValue([]) },
    };
    affinity = { relatedTo: jest.fn().mockResolvedValue([]) };
    products = {
      findPublicCardsByIds: jest.fn((ids: string[]) =>
        Promise.resolve(ids.map((id) => ({ id }))),
      ),
    };
    cache = { wrap: jest.fn((_k, _t, fn: () => unknown) => fn()) };
    service = new RelatedProductsService(
      prisma as never,
      products as never,
      affinity as never,
      cache as never,
    );
  });

  it('returns nothing for a product that is gone, inactive or in a hidden category', async () => {
    prisma.product.findFirst.mockResolvedValue(null);

    await expect(service.related('p1')).resolves.toEqual([]);
    expect(affinity.relatedTo).not.toHaveBeenCalled();
    expect(products.findPublicCardsByIds).not.toHaveBeenCalled();
  });

  it('never recommends the product itself and asks for cards of the ranked ids', async () => {
    const result = await service.related('p1');

    const candidateFilter = prisma.product.findMany.mock.calls[0][0].where;
    expect(candidateFilter.id).toEqual({ not: 'p1' });
    const ids = products.findPublicCardsByIds.mock.calls[0][0] as string[];
    expect(ids).not.toContain('p1');
    expect(ids.sort()).toEqual(['a', 'b']);
    expect(result.map((r: { id: string }) => r.id).sort()).toEqual(['a', 'b']);
  });

  it('includes sibling categories when the product sits under a parent category', async () => {
    prisma.product.findFirst.mockResolvedValue({
      id: 'p1',
      categoryId: 'c1',
      vendorId: 'v1',
      category: { parentId: 'parent' },
    });
    prisma.category.findMany.mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]);

    await service.related('p1');

    const or = prisma.product.findMany.mock.calls[0][0].where.AND[1].OR;
    expect(or[0]).toEqual({ categoryId: { in: ['c1', 'c2'] } });
    expect(or[1]).toEqual({ vendorId: 'v1' });
  });

  it('pulls in a co-purchased product from another category and ranks it', async () => {
    affinity.relatedTo.mockResolvedValue([
      { productId: 'far', score: 0.9, pairCount: 25 },
    ]);
    prisma.product.findMany
      .mockResolvedValueOnce([row('a'), row('b')])
      .mockResolvedValueOnce([row('far', 'c9', 'v9')]);

    await service.related('p1');

    expect(prisma.product.findMany.mock.calls[1][0].where.id).toEqual({
      in: ['far'],
    });
    const ids = products.findPublicCardsByIds.mock.calls[0][0] as string[];
    expect(ids).toContain('far');
    expect(ids[0]).toBe('far');
  });

  it('never recommends a co-purchased product that is no longer available', async () => {
    // The affinity table does not know about stock or visibility; the query that loads
    // the candidates does, and a product it leaves out cannot reach the shelf.
    affinity.relatedTo.mockResolvedValue([
      { productId: 'far', score: 0.6, pairCount: 25 },
      { productId: 'sold-out', score: 0.95, pairCount: 60 },
    ]);
    prisma.product.findMany
      .mockResolvedValueOnce([row('a')])
      .mockResolvedValueOnce([row('far', 'c9', 'v9')]); // 'sold-out' is left out by the database

    await service.related('p1');

    const ids = products.findPublicCardsByIds.mock.calls[0][0] as string[];
    expect(ids).toContain('far');
    expect(ids).not.toContain('sold-out');
  });

  it('does not fetch a co-purchased product twice when it is already a candidate', async () => {
    affinity.relatedTo.mockResolvedValue([
      { productId: 'a', score: 0.2, pairCount: 2 },
    ]);

    await service.related('p1');

    expect(prisma.product.findMany).toHaveBeenCalledTimes(1);
  });

  it('asks the precomputed table for what is bought together with this product, not the orders', async () => {
    await service.related('p1');

    expect(affinity.relatedTo).toHaveBeenCalledWith('p1');
  });

  it('caches the shelf per product for three minutes', async () => {
    await service.related('p1');

    expect(cache.wrap).toHaveBeenCalledWith(
      'recommendations:related:p1',
      180,
      expect.any(Function),
    );
  });

  it('works without a cache', async () => {
    const bare = new RelatedProductsService(
      prisma as never,
      products as never,
      affinity as never,
    );

    await expect(bare.related('p1')).resolves.toHaveLength(2);
  });
});
