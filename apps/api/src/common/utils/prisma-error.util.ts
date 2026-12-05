import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

export interface PrismaErrorResponse {
  status: HttpStatus;
  message: string;
}

/** Prisma codes that mean the database could not be reached or a connection could not be had in time. */
const DATABASE_UNAVAILABLE_CODES = new Set([
  'P1001', // cannot reach the server
  'P1002', // server reached but timed out
  'P1008', // operation timed out
  'P1017', // server closed the connection
  'P2024', // timed out getting a connection from the pool
]);

const DATABASE_UNAVAILABLE_MESSAGE =
  /ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|Connection terminated|timeout exceeded when trying to connect|Can't reach database server|the database system is (starting up|shutting down)/i;

/**
 * True when the error says the database is down or unreachable (not that the request was wrong), so
 * the caller can answer 503 and the client can retry, instead of a 400 or 500 that looks like a bug.
 */
export function isDatabaseUnavailable(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientInitializationError) return true;
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return DATABASE_UNAVAILABLE_CODES.has(error.code);
  }
  return (
    error instanceof Error && DATABASE_UNAVAILABLE_MESSAGE.test(error.message)
  );
}

export function getPrismaErrorDetail(
  error: Prisma.PrismaClientKnownRequestError,
): PrismaErrorResponse {
  switch (error.code) {
    case 'P2002': {
      const target = error.meta?.target;
      const targetStr = Array.isArray(target)
        ? target.join(', ')
        : typeof target === 'string'
          ? target
          : 'field';
      return {
        status: HttpStatus.CONFLICT,
        message: `A record with this ${targetStr} already exists`,
      };
    }
    case 'P2025':
      return {
        status: HttpStatus.NOT_FOUND,
        message: 'Record not found',
      };
    case 'P2003': {
      const fieldName =
        typeof error.meta?.field_name === 'string'
          ? error.meta.field_name
          : null;
      const message = fieldName
        ? `Invalid reference for field "${fieldName}"`
        : 'Invalid relation reference or related record not found';
      return {
        status: HttpStatus.BAD_REQUEST,
        message,
      };
    }
    case 'P1001':
    case 'P1002':
    case 'P1008':
    case 'P1017':
    case 'P2024':
      return {
        status: HttpStatus.SERVICE_UNAVAILABLE,
        message: 'The service is temporarily unavailable. Please try again.',
      };
    case 'P2021':
    case 'P2022':
      // Missing tables/columns are deployment or schema drift errors, not
      // invalid client input. Keep the response generic and report a 500.
      return {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'Database request failed',
      };
    default:
      return {
        status: HttpStatus.BAD_REQUEST,
        message: 'Database request failed',
      };
  }
}

/**
 * A delete that a RESTRICT foreign key blocks means the row has history (order lines, ledger
 * rows) that must be kept. Report it as a conflict with a message the caller chose; anything
 * else goes through mapPrismaError.
 */
export function mapDeleteBlockedByHistory(
  error: unknown,
  message: string,
): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2003'
  ) {
    throw new ConflictException(message);
  }
  return mapPrismaError(error);
}

export function mapPrismaError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const { status, message } = getPrismaErrorDetail(error);
    switch (status) {
      case HttpStatus.CONFLICT:
        throw new ConflictException(message);
      case HttpStatus.NOT_FOUND:
        throw new NotFoundException(message);
      case HttpStatus.BAD_REQUEST:
        throw new BadRequestException(message);
    }
  }
  throw error;
}
