"use client";

import Link from "@/components/navigation/AppLink";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";

interface Props {
  vendorDescription: string | null;
  vendorSlug?: string | null;
  description?: string | null;
}

/** "About the vendor" and "Product details", both closed until opened. */
export function ProductAccordions({ vendorDescription, vendorSlug, description }: Props) {
  const [aboutVendorOpen, setAboutVendorOpen] = useState(false);
  const [productDetailsOpen, setProductDetailsOpen] = useState(false);

  return (
    <div className="mt-8 sm:mt-10 divide-y divide-border/60 border-t border-border/60">
      {/* About the vendor Accordion */}
      <div className="py-4 sm:py-5">
        <button
          type="button"
          onClick={() => setAboutVendorOpen((prev) => !prev)}
          className="flex w-full items-center justify-between text-left text-sm sm:text-base font-bold text-foreground transition-colors hover:text-muted-foreground"
        >
          <span>About the vendor</span>
          {aboutVendorOpen ? (
            <ChevronUp className="h-4 w-4 sm:h-5 sm:w-5 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-4 w-4 sm:h-5 sm:w-5 text-muted-foreground" />
          )}
        </button>

        {aboutVendorOpen && (
          <div className="mt-3 text-xs sm:text-sm leading-relaxed text-muted-foreground animate-in fade-in-0 duration-200">
            <p>{vendorDescription || "No description provided by this vendor yet."}</p>
            {vendorSlug && (
              <Link
                href={`/vendor/${vendorSlug}`}
                className="mt-2.5 inline-block font-semibold text-foreground underline underline-offset-4 hover:text-muted-foreground transition-colors"
              >
                Visit Vendor Store &rarr;
              </Link>
            )}
          </div>
        )}
      </div>

      {/* Product Details Accordion */}
      <div className="py-4 sm:py-5">
        <button
          type="button"
          onClick={() => setProductDetailsOpen((prev) => !prev)}
          className="flex w-full items-center justify-between text-left text-sm sm:text-base font-bold text-foreground transition-colors hover:text-muted-foreground"
        >
          <span>Product Details</span>
          {productDetailsOpen ? (
            <ChevronUp className="h-4 w-4 sm:h-5 sm:w-5 text-muted-foreground" />
          ) : (
            <ChevronDown className="h-4 w-4 sm:h-5 sm:w-5 text-muted-foreground" />
          )}
        </button>

        {productDetailsOpen && (
          <div className="mt-3 text-xs sm:text-sm leading-relaxed text-muted-foreground whitespace-pre-line animate-in fade-in-0 duration-200">
            <p>
              {description ||
                "Handcrafted and curated with care by independent vendors."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
