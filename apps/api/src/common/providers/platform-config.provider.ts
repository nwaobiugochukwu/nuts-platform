import type { PlatformConfig } from '@api/common/types/platform-config.types';

/**
 * How the guards read the platform switches (maintenance mode, registrations). The platform module
 * implements it; guards in `common/` depend on this and never on a feature module.
 *
 * Implementations must not throw: if the switches cannot be read they return the last known value, or
 * the safe defaults (platform open).
 */
export abstract class PlatformConfigProvider {
  abstract getPlatformConfig(): Promise<PlatformConfig>;
}
