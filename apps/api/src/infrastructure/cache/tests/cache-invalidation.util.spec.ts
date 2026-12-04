import {
  encodeInvalidation,
  globToRegExp,
  parseInvalidation,
} from '../cache-invalidation.util';

describe('cache invalidation messages', () => {
  it('round-trips keys, a pattern and "all"', () => {
    for (const message of [
      { from: 'a', keys: ['product:1', 'product:2'] },
      { from: 'a', pattern: 'products:*' },
      { from: 'a', all: true as const },
    ]) {
      expect(parseInvalidation(encodeInvalidation(message))).toEqual(message);
    }
  });

  it.each([
    '',
    'not json',
    '{}',
    '{"from":1}',
    '{"from":"a"}',
    '{"from":"a","keys":[1]}',
    'null',
  ])('rejects malformed input %j', (raw) => {
    expect(parseInvalidation(raw)).toBeNull();
  });

  it('turns a glob into an anchored expression that escapes everything but *', () => {
    const re = globToRegExp('products:list:*');
    expect(re.test('products:list:page1')).toBe(true);
    expect(re.test('xproducts:list:page1')).toBe(false);
    expect(globToRegExp('a.b').test('axb')).toBe(false);
  });
});
