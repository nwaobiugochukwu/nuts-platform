"use client";

import Link from "@/components/navigation/AppLink";
import { ChevronRight } from "lucide-react";

export interface Crumb {
  name: string;
  href: string;
}

export function ProductBreadcrumbs({
  crumbs,
  productName,
}: {
  crumbs: Crumb[] | undefined;
  productName: string;
}) {
  return (
    <nav
      className="mb-4 flex flex-wrap items-center gap-1.5 text-xs sm:mb-8 sm:gap-2.5 sm:text-base"
      aria-label="Breadcrumb"
    >
      <Link
        href="/"
        className="text-muted-foreground hover:text-foreground transition-colors font-medium hover:underline underline-offset-4"
      >
        Home
      </Link>

      {crumbs && crumbs.length > 0 ? (
        crumbs.map((crumb, idx) => (
          <span key={crumb.href || idx} className="flex items-center gap-2 sm:gap-2.5">
            <ChevronRight className="h-4 w-4 shrink-0 text-neutral-400 dark:text-neutral-500" />
            <Link
              href={crumb.href}
              className="text-muted-foreground hover:text-foreground transition-colors font-medium hover:underline underline-offset-4"
            >
              {crumb.name}
            </Link>
          </span>
        ))
      ) : null}

      <span className="flex items-center gap-2 sm:gap-2.5">
        <ChevronRight className="h-4 w-4 shrink-0 text-neutral-400 dark:text-neutral-500" />
        <span className="text-foreground font-bold line-clamp-1 max-w-xs sm:max-w-md">
          {productName}
        </span>
      </span>
    </nav>

  );
}
