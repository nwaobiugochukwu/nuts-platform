import { serverFetch } from "@/api/core/server-fetcher";
import type { UserResponseDto } from "@/api/dto/user";

/** The signed-in shopper's account (profile and saved address), read on the server with their cookies. */
export async function serverGetAccount(): Promise<UserResponseDto | null> {
  return serverFetch<UserResponseDto>("/account", {
    revalidate: 0,
    forwardCookies: true,
  });
}
