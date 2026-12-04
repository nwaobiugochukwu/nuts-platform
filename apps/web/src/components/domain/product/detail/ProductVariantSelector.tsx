"use client";

import type { PublicVariantSummaryDto } from "@/api/dto/product";

interface Props {
  optionGroups: Array<{ name: string; values: string[] }>;
  selectedOptions: Record<string, string>;
  variants: PublicVariantSummaryDto[];
  selectedVariant: PublicVariantSummaryDto | null;
  onSelectOption: (groupName: string, optionValue: string) => void;
}

/** One button group per variant option (size, colour, ...). */
export function ProductVariantSelector({ optionGroups, selectedOptions, variants, selectedVariant, onSelectOption }: Props) {
  if (optionGroups.length === 0) return null;

  return (
      <div className="mt-5 space-y-4 sm:mt-7 sm:space-y-5">
        {optionGroups.map(({ name, values }) => (
          <fieldset key={name} className="space-y-2">
            <legend className="text-xs sm:text-sm font-semibold text-foreground">
              {name}: <span className="font-normal text-muted-foreground">{selectedOptions[name] ?? "Choose an option"}</span>
            </legend>
            <div className="flex flex-wrap gap-2">
              {values.map((value) => {
                const isSelected = selectedOptions[name] === value;
                const isAvailable = variants.some((v) =>
                  v.options?.some((opt) => opt.name === name && opt.value === value)
                );
                const hasStock = variants.some((v) =>
                  v.inStock &&
                  v.stock > 0 &&
                  v.options?.some((opt) => opt.name === name && opt.value === value)
                );
                return (
                  <button
                    key={`${name}:${value}`}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={!isAvailable}
                    onClick={() => onSelectOption(name, value)}
                    className={`rounded-lg sm:rounded-xl border px-3 py-1.5 sm:px-4 sm:py-2 text-xs sm:text-sm font-medium transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                      isSelected
                        ? "border-primary bg-primary text-primary-foreground shadow-xs font-semibold"
                        : "border-border bg-card text-foreground hover:border-foreground/40"
                    } ${!hasStock && !isSelected ? "opacity-60" : ""}`}
                  >
                    <span className="capitalize">{value}</span>
                    {!hasStock && (
                      <span className="ml-1 text-[10px] sm:text-[11px] font-normal opacity-70">(Out of stock)</span>
                    )}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}
        {Object.keys(selectedOptions).length === optionGroups.length && !selectedVariant && (
          <p className="text-xs sm:text-sm text-muted-foreground">This option combination is unavailable.</p>
        )}
      </div>
  );
}
