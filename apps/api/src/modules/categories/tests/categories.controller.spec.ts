import { PATH_METADATA } from '@nestjs/common/constants';
import { CategoriesController } from '../controllers/categories.controller';

describe('CategoriesController', () => {
  const proto = CategoriesController.prototype as unknown as Record<
    string,
    unknown
  >;
  const routes = Object.getOwnPropertyNames(proto).filter(
    (name) =>
      name !== 'constructor' &&
      Reflect.hasMetadata(PATH_METADATA, proto[name] as object),
  );

  it('serves one public route: the whole category tree', () => {
    // Roots, children, breadcrumbs, slug and path lookups and search are all answered from the
    // tree, so adding a second route here means a second request the page does not need.
    expect(routes).toEqual(['getCategories']);
  });

  it('asks the service for the active, non-archived tree', async () => {
    const service = { getTree: jest.fn().mockResolvedValue([]) };
    const controller = new CategoriesController(service as never);

    await controller.getCategories();

    expect(service.getTree).toHaveBeenCalledWith(false, false);
  });

  it('lets browsers and shared caches keep the tree for five minutes', () => {
    const headers = Reflect.getMetadata(
      '__headers__',
      CategoriesController.prototype.getCategories,
    ) as Array<{ name: string; value: string }>;

    expect(headers).toContainEqual({
      name: 'Cache-Control',
      value: 'public, max-age=300, stale-while-revalidate=600',
    });
  });
});
