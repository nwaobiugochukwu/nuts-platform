import { DeactivateAccountResponseDto } from '../dto/deactivate-account-response.dto';

/**
 * What "delete my account" did: removed an account that had no history, or deactivated one that
 * has orders, payments or wallet history that must be kept.
 */
export type PermanentDeleteOutcome =
  | { deleted: true }
  | { deleted: false; deactivation: DeactivateAccountResponseDto };
