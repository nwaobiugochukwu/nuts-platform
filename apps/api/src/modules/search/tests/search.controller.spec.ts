import { PATH_METADATA } from '@nestjs/common/constants';
import { SearchController } from '../controllers/search.controller';

describe('SearchController', () => {
  it('serves autocomplete only: the search bar and drawer are its only callers', () => {
    // Full "search" routes (GET /search and POST /search/query) used to sit beside it with no caller.
    // Ranked product results come from GET /products.
    const proto = SearchController.prototype as unknown as Record<
      string,
      object
    >;
    const routes = Object.getOwnPropertyNames(proto).filter(
      (name) =>
        name !== 'constructor' &&
        Reflect.hasMetadata(PATH_METADATA, proto[name]),
    );

    expect(routes).toEqual(['autocomplete']);
  });

  it('turns the service answer into the paginated shape the search bar reads', async () => {
    const service = {
      autocomplete: jest.fn().mockResolvedValue([{ id: 'p1' }, { id: 'p2' }]),
    };
    const controller = new SearchController(service as never);

    const result = await controller.autocomplete({
      query: 'shoe',
      limit: 5,
    });

    expect(service.autocomplete).toHaveBeenCalledWith('shoe', undefined, 5);
    expect(result.results).toHaveLength(2);
    expect(result.pagination).toMatchObject({
      totalItems: 2,
      page: 1,
      limit: 5,
      hasNextPage: false,
    });
  });

  it('answers an empty search with no results rather than an error', async () => {
    const service = { autocomplete: jest.fn().mockResolvedValue(undefined) };
    const controller = new SearchController(service as never);

    const result = await controller.autocomplete({});

    expect(service.autocomplete).toHaveBeenCalledWith('', undefined, 10);
    expect(result.results).toEqual([]);
  });
});
