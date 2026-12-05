"use client";

import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { forwardRef, useCallback, type ComponentProps } from "react";

type AppLinkProps = ComponentProps<typeof NextLink>;

/** Pages that must never be fetched ahead of a click (they act on arrival). */
const NO_PREFETCH = /^\/(auth\/logout|logout)(\/|\?|$)/;

/** Hrefs already prefetched in this tab, so a hover that comes back does not ask again. */
const prefetched = new Set<string>();

/**
 * The storefront link. Nothing is prefetched when the link merely scrolls into view (a shelf of twelve
 * cards would fetch twelve pages nobody opens); the page is prefetched when the shopper shows intent:
 * pointer over it, keyboard focus or a touch. That is the moment a click is likely, and it still gives
 * the page a head start of a few hundred milliseconds. Prefetching only does anything in a production
 * build; in development it is a no-op, so development timings stay honest about the slow path.
 */
export const AppLink = forwardRef<HTMLAnchorElement, AppLinkProps>(
  function AppLink({ onMouseEnter, onFocus, onTouchStart, ...props }, ref) {
    const router = useRouter();
    const href = typeof props.href === "string" ? props.href : null;

    const warm = useCallback(() => {
      if (!href || !href.startsWith("/") || NO_PREFETCH.test(href) || prefetched.has(href)) return;
      prefetched.add(href);
      try {
        router.prefetch(href);
      } catch {
        prefetched.delete(href);
      }
    }, [href, router]);

    return (
      <NextLink
        {...props}
        ref={ref}
        prefetch={false}
        onMouseEnter={(event) => {
          warm();
          onMouseEnter?.(event);
        }}
        onFocus={(event) => {
          warm();
          onFocus?.(event);
        }}
        onTouchStart={(event) => {
          warm();
          onTouchStart?.(event);
        }}
      />
    );
  },
);

AppLink.displayName = "AppLink";

export default AppLink;
