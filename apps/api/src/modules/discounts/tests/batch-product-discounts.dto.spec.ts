import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { BatchProductDiscountsDto } from '../dto';

const problems = (body: unknown) =>
  validateSync(plainToInstance(BatchProductDiscountsDto, body), {
    whitelist: true,
    forbidNonWhitelisted: true,
  }).map((e) => Object.values(e.constraints ?? {}).join('; '));

const uuid = (n: number) =>
  `1625d433-56d9-4443-80df-${String(n).padStart(12, '0')}`;

describe('BatchProductDiscountsDto', () => {
  it('accepts one to a hundred product ids', () => {
    expect(problems({ productIds: [uuid(1)] })).toEqual([]);
    expect(
      problems({ productIds: Array.from({ length: 100 }, (_, i) => uuid(i)) }),
    ).toEqual([]);
  });

  it('needs at least one id', () => {
    expect(problems({ productIds: [] }).join()).toMatch(/at least 1/);
    expect(problems({})).not.toEqual([]);
  });

  it('refuses more than a hundred ids', () => {
    const many = Array.from({ length: 101 }, (_, i) => uuid(i));
    expect(problems({ productIds: many }).join()).toMatch(/more than 100/);
  });

  it('refuses ids that are not UUIDs', () => {
    expect(problems({ productIds: ['not-a-uuid'] }).join()).toMatch(/UUID/);
  });

  it('no longer takes a single productId: that is the single-product endpoint', () => {
    expect(problems({ productIds: [uuid(1)], productId: uuid(2) })).not.toEqual(
      [],
    );
  });
});
