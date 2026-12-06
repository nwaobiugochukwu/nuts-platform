import { SetMetadata } from '@nestjs/common';

export const HUB_ACCESS_KEY = 'hubAccess';

/**
 * Marks an admin route (or controller) that hub-only admins may use. Every other admin route refuses
 * them, so a new admin screen is closed to hub staff unless someone decides otherwise.
 */
export const HubAccess = () => SetMetadata(HUB_ACCESS_KEY, true);
