import { AdminScope, ROLE } from '@prisma/client';

export type AuthenticatedUser = {
  id: string;
  email: string;
  role: ROLE;
  firstName: string | null;
  lastName: string | null;
  sessionId?: string;
  /** Admins only: FULL for every admin screen, HUB for the hub console alone. */
  adminScope?: AdminScope;
};
