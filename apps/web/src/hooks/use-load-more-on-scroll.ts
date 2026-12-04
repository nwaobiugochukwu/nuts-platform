"use client";

import { useEffect, useRef } from "react";

interface LoadMoreOnScrollOptions {
  hasNextPage: boolean | undefined;
  isFetchingNextPage: boolean;
  fetchNextPage: () => unknown;
  /** How far before the bottom the next page starts loading, so it is ready before it is needed. */
  rootMargin?: string;
}

/**
 * Loads the next page by itself as the reader scrolls down. Put the returned ref on an empty element
 * after the list: when that element comes within `rootMargin` of the screen, the next page loads.
 *
 * While a page is loading the observer is rebuilt when it finishes, so a page too short to push the
 * marker off screen immediately asks for the one after it.
 */
export function useLoadMoreOnScroll({
  hasNextPage,
  isFetchingNextPage,
  fetchNextPage,
  rootMargin = "350px",
}: LoadMoreOnScrollOptions) {
  const sentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasNextPage) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { rootMargin },
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, rootMargin]);

  return sentinelRef;
}
