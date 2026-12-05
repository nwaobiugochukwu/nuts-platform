import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  getPrismaErrorDetail,
  isDatabaseUnavailable,
  mapDeleteBlockedByHistory,
  mapPrismaError,
} from '../prisma-error.util';

const knownError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('failed', {
    code,
    clientVersion: '7.0.0',
  });

describe('mapDeleteBlockedByHistory', () => {
  it('turns a RESTRICT foreign key refusal (P2003) into a conflict with the caller message', () => {
    expect(() =>
      mapDeleteBlockedByHistory(knownError('P2003'), 'History must be kept.'),
    ).toThrow(new ConflictException('History must be kept.'));
  });

  it('leaves other Prisma errors to the standard mapping', () => {
    expect(() =>
      mapDeleteBlockedByHistory(knownError('P2025'), 'ignored'),
    ).toThrow(NotFoundException);
    expect(() =>
      mapDeleteBlockedByHistory(knownError('P2002'), 'ignored'),
    ).toThrow(ConflictException);
  });

  it('rethrows an unknown error unchanged', () => {
    const failure = new Error('connection lost');

    expect(() => mapDeleteBlockedByHistory(failure, 'ignored')).toThrow(
      failure,
    );
  });

  it('does not change how mapPrismaError reports P2003 elsewhere', () => {
    expect(() => mapPrismaError(knownError('P2003'))).toThrow(
      BadRequestException,
    );
  });
});

describe('database unavailable', () => {
  it('recognises connection and pool-timeout codes, and answers them with 503', () => {
    for (const code of ['P1001', 'P1002', 'P1008', 'P1017', 'P2024']) {
      expect(isDatabaseUnavailable(knownError(code))).toBe(true);
      expect(getPrismaErrorDetail(knownError(code)).status).toBe(503);
    }
  });

  it('recognises driver connection failures by message', () => {
    expect(
      isDatabaseUnavailable(new Error('connect ECONNREFUSED 10.0.0.2:5432')),
    ).toBe(true);
    expect(
      isDatabaseUnavailable(
        new Error('timeout exceeded when trying to connect'),
      ),
    ).toBe(true);
  });

  it('does not treat a normal query error as an outage', () => {
    expect(isDatabaseUnavailable(knownError('P2002'))).toBe(false);
    expect(isDatabaseUnavailable(new Error('Unique constraint failed'))).toBe(
      false,
    );
    expect(isDatabaseUnavailable('boom')).toBe(false);
  });
});
