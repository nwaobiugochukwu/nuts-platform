"use client";

import { RemoteImage } from "@/components/ui/RemoteImage";
import { ChevronRight, ShoppingBag } from "lucide-react";

interface Props {
  images: string[];
  activeImage: string | undefined;
  selectedImageIndex: number;
  onSelectImage: (index: number) => void;
  onNextImage: () => void;
  productName: string;
}

/** The large product image with its next-arrow and the thumbnail strip. */
export function ProductGallery({
  images,
  activeImage,
  selectedImageIndex,
  onSelectImage,
  onNextImage,
  productName,
}: Props) {
  return (
    <div className="flex flex-col gap-3 sm:gap-4">
      <div className="relative aspect-square w-full max-h-[500px] overflow-hidden rounded-2xl bg-neutral-50 dark:bg-neutral-900/40 border border-border/40 flex items-center justify-center">
        {activeImage ? (
          <RemoteImage
            src={activeImage}
            alt={productName}
            className="h-full w-full object-contain p-2 sm:p-4 md:p-6 transition-all duration-300"
            priority
            loading="eager"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-muted-foreground/30">
            <ShoppingBag className="h-20 w-20 stroke-[1.2]" />
          </div>
        )}

        {/* Floating Next Image Arrow */}
        {images.length > 1 && (
          <button
            type="button"
            onClick={onNextImage}
            aria-label="Next image"
            className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full bg-white/90 dark:bg-neutral-800/90 text-neutral-800 dark:text-neutral-100 dark:border dark:border-neutral-700/60 shadow-md backdrop-blur-xs hover:scale-105 active:scale-95 transition-all"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        )}

      </div>

      {/* Thumbnail Strip with Active Line Indicator */}
      {images.length > 1 && (
        <div className="flex items-center gap-2 sm:gap-3 overflow-x-auto pb-2 scrollbar-none [scrollbar-width:none]">
          {images.map((img, idx) => {
            const isActive = selectedImageIndex === idx;
            return (
              <div key={idx} className="flex flex-col items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onSelectImage(idx)}
                  aria-label={`View image ${idx + 1}`}
                  className={`relative h-14 w-14 sm:h-20 sm:w-20 overflow-hidden rounded-lg sm:rounded-xl p-1 border transition-all ${
                    isActive
                      ? "border-black dark:border-white shadow-xs"
                      : "border-border/60 opacity-60 hover:opacity-100"
                  }`}
                >
                  <RemoteImage
                    src={img}
                    alt={`${productName} view ${idx + 1}`}
                    className="h-full w-full object-contain"
                  />
                </button>
                {/* Active line indicator under thumbnail */}
                <div
                  className={`h-0.5 sm:h-1 rounded-full transition-all duration-200 ${
                    isActive
                      ? "w-6 sm:w-10 bg-black dark:bg-white"
                      : "w-0 bg-transparent"
                  }`}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>

  );
}
