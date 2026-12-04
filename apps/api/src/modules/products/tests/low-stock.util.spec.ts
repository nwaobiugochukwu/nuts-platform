import { LOW_STOCK } from '@api/common/constants';
import {
  effectiveLowStockThreshold,
  isLowStock,
  stockTransition,
} from '../utils/low-stock.util';

describe('low stock rule', () => {
  const T = LOW_STOCK.THRESHOLD;

  it('uses the platform default when the product has no threshold', () => {
    expect(effectiveLowStockThreshold()).toBe(T);
    expect(effectiveLowStockThreshold(null)).toBe(T);
    expect(effectiveLowStockThreshold(0)).toBe(T);
    expect(effectiveLowStockThreshold(-3)).toBe(T);
    expect(effectiveLowStockThreshold(2.5)).toBe(T);
  });

  it('prefers the per-product threshold', () => {
    expect(effectiveLowStockThreshold(12)).toBe(12);
  });

  it('is inclusive at the threshold and excludes zero', () => {
    expect(isLowStock(0)).toBe(false);
    expect(isLowStock(1)).toBe(true);
    expect(isLowStock(T)).toBe(true);
    expect(isLowStock(T + 1)).toBe(false);
    expect(isLowStock(-1)).toBe(false);
  });

  it('honours a per-product threshold at its boundary', () => {
    expect(isLowStock(10, 10)).toBe(true);
    expect(isLowStock(11, 10)).toBe(false);
    expect(isLowStock(3, 2)).toBe(false);
  });

  describe('stockTransition', () => {
    it('flags low stock only when stock fell into the low range', () => {
      expect(stockTransition(T + 1, T).lowStock).toBe(true);
      expect(stockTransition(T + 2, T + 1).lowStock).toBe(false);
      expect(stockTransition(T, T - 1).lowStock).toBe(true);
      expect(stockTransition(2, 3).lowStock).toBe(false);
    });

    it('flags out of stock when stock reaches zero from above', () => {
      expect(stockTransition(1, 0)).toEqual({
        lowStock: false,
        outOfStock: true,
        restocked: false,
      });
      expect(stockTransition(0, 0).outOfStock).toBe(false);
    });

    it('flags restocked when stock rises from zero', () => {
      expect(stockTransition(0, 1)).toEqual({
        lowStock: false,
        outOfStock: false,
        restocked: true,
      });
      expect(stockTransition(1, 2).restocked).toBe(false);
    });

    it('uses the per-product threshold', () => {
      expect(stockTransition(11, 10, 10).lowStock).toBe(true);
      expect(stockTransition(6, 5, 3).lowStock).toBe(false);
    });
  });
});
