import { getStockStatus } from '../stock-status.util';

describe('getStockStatus', () => {
  it('says how many are left only when stock is low, and never otherwise', () => {
    expect(getStockStatus(3, true)).toEqual({
      inStock: true,
      stockStatus: 'Few items left',
      stockLeft: 3,
    });
    expect(getStockStatus(50, true)).toEqual({
      inStock: true,
      stockStatus: 'In stock',
      stockLeft: null,
    });
  });

  it('treats the low-stock level as inclusive: at the level is "few left"', () => {
    expect(getStockStatus(5, true).stockStatus).toBe('Few items left');
    expect(getStockStatus(6, true).stockStatus).toBe('In stock');
  });

  it('uses the product’s own low-stock level when it has one', () => {
    expect(getStockStatus(8, true, 10)).toMatchObject({
      stockStatus: 'Few items left',
      stockLeft: 8,
    });
    expect(getStockStatus(8, true, 3)).toMatchObject({
      stockStatus: 'In stock',
      stockLeft: null,
    });
  });

  it('reports none or an item not for sale as out of stock, with no number', () => {
    expect(getStockStatus(0, true)).toEqual({
      inStock: false,
      stockStatus: 'Out of stock',
      stockLeft: null,
    });
    expect(getStockStatus(9, false)).toEqual({
      inStock: false,
      stockStatus: 'Inactive',
      stockLeft: null,
    });
  });
});
