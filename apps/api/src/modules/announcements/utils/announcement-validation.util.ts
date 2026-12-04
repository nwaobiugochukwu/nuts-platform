import { AnnouncementAudience } from '@prisma/client';
import { ANNOUNCEMENT_DESTINATIONS } from '../constants/announcement-delivery.constants';

export const RETIRED_AUDIENCE_MESSAGE =
  'Administrator campaign audiences are retired. Choose customers or vendors before scheduling or publishing.';
export const INVALID_DESTINATION_MESSAGE =
  'Choose an in-app destination available to the selected audience.';

/** Why an announcement cannot target this audience, or null when it can. */
export function audienceProblem(audience: AnnouncementAudience): string | null {
  return audience === AnnouncementAudience.CUSTOMERS ||
    audience === AnnouncementAudience.VENDORS
    ? null
    : RETIRED_AUDIENCE_MESSAGE;
}

/** Why this in-app link is not allowed for the audience, or null when it is fine (or absent). */
export function destinationProblem(
  audience: AnnouncementAudience,
  link: string | null | undefined,
): string | null {
  if (!link) return null;
  return ANNOUNCEMENT_DESTINATIONS[audience].has(link)
    ? null
    : INVALID_DESTINATION_MESSAGE;
}
