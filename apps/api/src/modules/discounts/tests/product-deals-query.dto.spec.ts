import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ProductDealsQueryDto } from '../dto';

const check = (query: unknown) => {
  const dto = plainToInstance(ProductDealsQueryDto, query, {
    enableImplicitConversion: true,
  });
  const problems = validateSync(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  }).map((e) => Object.values(e.constraints ?? {}).join('; '));
  return { dto, problems };
};

const uuid = (n: number) =>
  `1625d433-56d9-4443-80df-${String(n).padStart(12, '0')}`;

describe('ProductDealsQueryDto', () => {
  it('reads a comma-separated list of product ids', () => {
    const { dto, problems } = check({ productIds: `${uuid(1)}, ${uuid(2)}` });

    expect(problems).toEqual([]);
    expect(dto.productIds).toEqual([uuid(1), uuid(2)]);
  });

  it('reads the repeated form ?productIds=a&productIds=b as well', () => {
    const { dto, problems } = check({ productIds: [uuid(1), uuid(2)] });

    expect(problems).toEqual([]);
    expect(dto.productIds).toEqual([uuid(1), uuid(2)]);
  });

  it('accepts one to a hundred ids', () => {
    expect(check({ productIds: uuid(1) }).problems).toEqual([]);
    const hundred = Array.from({ length: 100 }, (_, i) => uuid(i)).join(',');
    expect(check({ productIds: hundred }).problems).toEqual([]);
  });

  it('needs at least one id', () => {
    expect(check({ productIds: '' }).problems.join()).toMatch(/at least 1/);
    expect(check({}).problems).not.toEqual([]);
  });

  it('refuses more than a hundred ids', () => {
    const many = Array.from({ length: 101 }, (_, i) => uuid(i)).join(',');
    expect(check({ productIds: many }).problems.join()).toMatch(
      /more than 100/,
    );
  });

  it('refuses ids that are not UUIDs', () => {
    expect(check({ productIds: 'not-a-uuid' }).problems.join()).toMatch(/UUID/);
  });

  it('allows only include=vouchers', () => {
    expect(
      check({ productIds: uuid(1), include: 'vouchers' }).problems,
    ).toEqual([]);
    expect(
      check({ productIds: uuid(1), include: 'everything' }).problems,
    ).not.toEqual([]);
  });

  it('refuses unknown parameters', () => {
    expect(
      check({ productIds: uuid(1), productId: uuid(2) }).problems,
    ).not.toEqual([]);
  });
});
