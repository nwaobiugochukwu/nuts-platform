import { CustomerLayout } from "@/components/layout/CustomerLayout";
import { ProductGridSkeleton } from "@/components/feedback/ProductGridSkeleton";
import { Skeleton } from "@/components/ui/skeleton";

export type PageSkeletonVariant = "grid" | "list" | "detail" | "form";

interface PageSkeletonProps {
  variant: PageSkeletonVariant;
  /** False when a parent layout already draws the storefront header and footer. */
  shell?: boolean;
}

function Heading() {
  return (
    <div className="mb-6 space-y-2 border-b border-border/50 pb-5 sm:mb-8">
      <Skeleton className="h-8 w-56 max-w-full rounded-xl sm:h-10" />
      <Skeleton className="h-4 w-80 max-w-full rounded-lg" />
    </div>
  );
}

function Body({ variant }: { variant: PageSkeletonVariant }) {
  if (variant === "grid") return <ProductGridSkeleton count={8} />;
  if (variant === "list") {
    return (
      <div className="space-y-3">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-24 w-full rounded-2xl" />
        ))}
      </div>
    );
  }
  if (variant === "detail") {
    return (
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-4">
          <Skeleton className="h-40 w-full rounded-2xl" />
          <Skeleton className="h-64 w-full rounded-2xl" />
        </div>
        <Skeleton className="h-72 w-full rounded-2xl" />
      </div>
    );
  }
  return (
    <div className="max-w-2xl space-y-4">
      {Array.from({ length: 4 }).map((_, index) => (
        <Skeleton key={index} className="h-14 w-full rounded-xl" />
      ))}
      <Skeleton className="h-11 w-40 rounded-full" />
    </div>
  );
}

/**
 * The loading screen every route uses: a heading and a body with fixed sizes, so nothing moves when the
 * real page arrives. Pick the variant closest to the page; a route's own `loading.tsx` is one line.
 */
export function PageSkeleton({ variant, shell = true }: PageSkeletonProps) {
  const content = (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8" aria-busy="true" aria-live="polite">
      <Heading />
      <Body variant={variant} />
    </div>
  );
  return shell ? <CustomerLayout>{content}</CustomerLayout> : content;
}
