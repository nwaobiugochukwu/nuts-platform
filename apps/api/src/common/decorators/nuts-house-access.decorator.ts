import { SetMetadata } from '@nestjs/common';

export const NUTS_HOUSE_ACCESS_KEY = 'nutsHouseAccess';

/**
 * Marks an admin route (or controller) that NUTS-House-only admins may use. Every other admin route refuses
 * them, so a new admin screen is closed to NUTS House staff unless someone decides otherwise.
 */
export const NutsHouseAccess = () => SetMetadata(NUTS_HOUSE_ACCESS_KEY, true);
