/**
 * The "You may also like" shelf while its products load: the same heading and a grid of the same
 * size as the real cards, so nothing moves when they arrive. It is a plain server-safe component, so
 * it can be the fallback of the streamed shelf and the browser's own loading state alike.
 */
export function RelatedShelfSkeleton({ count = 4 }: { count?: number }) {
  return (
    <section
      className="mt-12 border-t border-border/60 pt-10 sm:mt-16 sm:pt-12"
      aria-labelledby="related-products-heading"
      aria-busy="true"
    >
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Keep exploring
          </p>
          <h2
            id="related-products-heading"
            className="mt-1 text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            You may also like
          </h2>
        </div>
      </div>
      <RelatedShelfSkeletonGrid count={count} />
    </section>
  );
}

/** Just the placeholder cards (the shelf draws its own heading around them). */
export function RelatedShelfSkeletonGrid({ count = 4 }: { count?: number }) {
  return (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-5 lg:grid-cols-4" role="status">
          <span className="sr-only">Loading similar products</span>
          {Array.from({ length: count }, (_, index) => (
            <div key={index} className="animate-pulse">
              <div className="aspect-[3/4] rounded-2xl bg-muted" />
              <div className="mt-3 h-4 w-3/4 rounded bg-muted" />
              <div className="mt-2 h-4 w-1/3 rounded bg-muted" />
            </div>
          ))}
        </div>
  );
}
