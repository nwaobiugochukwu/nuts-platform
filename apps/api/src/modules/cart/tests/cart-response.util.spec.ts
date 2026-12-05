import { transformOptions, variantLabel } from '../utils/cart-response.util';

describe('cart response mapping', () => {
  it('reads the current option format and skips malformed entries', () => {
    expect(
      transformOptions([
        { name: 'Color', value: 'Black' },
        { name: 'Size', value: 7 },
        { name: 'Broken' },
        null,
      ]),
    ).toEqual([
      { name: 'Color', value: 'Black' },
      { name: 'Size', value: '7' },
    ]);
  });

  it('reads the legacy object format', () => {
    expect(transformOptions({ Color: 'Black', Size: 'M' })).toEqual([
      { name: 'Color', value: 'Black' },
      { name: 'Size', value: 'M' },
    ]);
  });

  it('gives nothing for empty or unusable options', () => {
    expect(transformOptions(null)).toEqual([]);
    expect(transformOptions('text')).toEqual([]);
  });

  it('labels a variant as "Name: value" pairs, or null when it has none', () => {
    expect(
      variantLabel([
        { name: 'Color', value: 'Black' },
        { name: 'Size', value: 'M' },
      ]),
    ).toBe('Color: Black, Size: M');
    expect(variantLabel([])).toBeNull();
  });
});
