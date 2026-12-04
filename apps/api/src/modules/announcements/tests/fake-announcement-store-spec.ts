import { AnnouncementStatus } from '@prisma/client';

export interface FakeAnnouncementRow {
  id: string;
  title: string;
  message: string;
  audience: string;
  priority: string;
  link: string | null;
  status: AnnouncementStatus;
  scheduledAt: Date | null;
  processingAt: Date | null;
  publishedAt: Date | null;
  recipientCount: number;
  lastError: string | null;
  createdByAdminId: string | null;
}

type Where = Record<string, unknown>;
interface Condition {
  in?: unknown[];
  lte?: Date;
  lt?: Date;
}

function matches(row: FakeAnnouncementRow, where: Where): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return (cond as Where[]).some((w) => matches(row, w));
    const value = (row as unknown as Record<string, unknown>)[key];
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      const c = cond as Condition;
      if (c.in) return c.in.includes(value);
      if (c.lte) return value instanceof Date && value <= c.lte;
      if (c.lt) return value instanceof Date && value < c.lt;
      return false;
    }
    return value === cond;
  });
}

/**
 * A tiny in-memory stand-in for `prisma.announcement`, enough to exercise the conditional
 * updates the services rely on (the second claim of the same row must find nothing to update).
 */
export function fakeAnnouncementStore(initial: Partial<FakeAnnouncementRow>) {
  const row: FakeAnnouncementRow = {
    id: 'a-1',
    title: 'Sale',
    message: 'Big sale',
    audience: 'CUSTOMERS',
    priority: 'MEDIUM',
    link: null,
    status: AnnouncementStatus.DRAFT,
    scheduledAt: null,
    processingAt: null,
    publishedAt: null,
    recipientCount: 0,
    lastError: null,
    createdByAdminId: 'admin-1',
    ...initial,
  };
  const announcement = {
    create: jest.fn(({ data }: { data: Partial<FakeAnnouncementRow> }) => {
      Object.assign(row, data, { status: AnnouncementStatus.DRAFT });
      return Promise.resolve({ ...row });
    }),
    findUnique: jest.fn(() => Promise.resolve({ ...row })),
    updateMany: jest.fn(
      ({
        where,
        data,
      }: {
        where: Where;
        data: Partial<FakeAnnouncementRow>;
      }) => {
        if (!matches(row, where)) return Promise.resolve({ count: 0 });
        Object.assign(row, data);
        return Promise.resolve({ count: 1 });
      },
    ),
  };
  return { row, announcement };
}
