import { CustomerLayout } from "@/components/layout/CustomerLayout";
import { Skeleton } from "@/components/ui/skeleton";

/** Same grid as the checkout, so nothing moves when the page arrives. */
export default function CheckoutLoading() {
  return (
    <CustomerLayout hideBottomNav>
      <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 pb-36 pt-4 sm:pt-6 lg:pb-16">
        <div className="mb-4 sm:mb-8 border-b border-border pb-3 sm:pb-5">
          <Skeleton className="mb-2 h-4 w-40" />
          <Skeleton className="h-9 w-48" />
        </div>
        <div className="grid items-start gap-5 sm:gap-8 lg:grid-cols-[minmax(0,1fr)_400px] xl:grid-cols-[minmax(0,1fr)_440px] lg:gap-10">
          <div className="space-y-4 sm:space-y-6">
            <Skeleton className="h-64 rounded-3xl" />
            <Skeleton className="h-28 rounded-3xl" />
            <Skeleton className="h-28 rounded-3xl" />
          </div>
          <Skeleton className="hidden h-96 rounded-3xl lg:block" />
        </div>
      </div>
    </CustomerLayout>
  );
}
