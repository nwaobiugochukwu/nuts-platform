import { AdminScope, ROLE } from '@prisma/client';

export type AuthenticatedUser = {
  id: string;
  email: string;
  role: ROLE;
  firstName: string | null;
  lastName: string | null;
  sessionId?: string;
  /** Admins only: FULL for every admin screen, NUTS_HOUSE for NUTS House console alone. */
  adminScope?: AdminScope;
};
