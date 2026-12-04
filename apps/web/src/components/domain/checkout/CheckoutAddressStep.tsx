"use client";

import type { ShippingInformation } from "@/api/dto/user";
import { FormInput } from "@/components/form/FormInput";

interface Props {
  defaultAddress: ShippingInformation | null | undefined;
  hasDefaultAddress: boolean;
  effectiveAddressMode: "default" | "new";
  setAddressMode: (mode: "default" | "new") => void;
  saveAsDefault: boolean;
  setSaveAsDefault: (value: boolean) => void;
}

/** Step 1: use the saved address or type a new one. */
export function CheckoutAddressStep({
  defaultAddress,
  hasDefaultAddress,
  effectiveAddressMode,
  setAddressMode,
  saveAsDefault,
  setSaveAsDefault,
}: Props) {
  return (
    <div className="rounded-2xl sm:rounded-3xl border border-border bg-card p-4 sm:p-6 lg:p-7 shadow-xs">
      <div className="flex items-center gap-2.5 mb-4 sm:mb-6">
        <span className="flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
          1
        </span>
        <h2 className="text-base sm:text-lg font-semibold text-foreground">
          Shipping &amp; Delivery Address
        </h2>
      </div>

      {/* Address Choice: Default vs New Address */}
      {hasDefaultAddress && defaultAddress && (
        <div className="mb-4 sm:mb-6 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setAddressMode("default")}
              className={`rounded-xl sm:rounded-2xl border p-3 sm:p-4 text-left transition-all cursor-pointer ${
                effectiveAddressMode === "default"
                  ? "border-primary bg-primary/5 shadow-xs ring-1 ring-primary"
                  : "border-border hover:border-primary/50 bg-card"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs sm:text-sm font-semibold text-foreground truncate">
                  Default Address
                </span>
                {effectiveAddressMode === "default" && (
                  <span className="flex h-4 w-4 sm:h-4.5 sm:w-4.5 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
                    ✓
                  </span>
                )}
              </div>
              <p className="mt-1 line-clamp-1 text-[11px] sm:text-xs text-muted-foreground">
                {defaultAddress.street}, {defaultAddress.city}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setAddressMode("new")}
              className={`rounded-xl sm:rounded-2xl border p-3 sm:p-4 text-left transition-all cursor-pointer ${
                effectiveAddressMode === "new"
                  ? "border-primary bg-primary/5 shadow-xs ring-1 ring-primary"
                  : "border-border hover:border-primary/50 bg-card"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs sm:text-sm font-semibold text-foreground truncate">
                  New Address
                </span>
                {effectiveAddressMode === "new" && (
                  <span className="flex h-4 w-4 sm:h-4.5 sm:w-4.5 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
                    ✓
                  </span>
                )}
              </div>
              <p className="mt-1 line-clamp-1 text-[11px] sm:text-xs text-muted-foreground">
                Different location
              </p>
            </button>
          </div>

          {/* Summary of default address when selected */}
          {effectiveAddressMode === "default" && (
            <div className="space-y-1 rounded-xl sm:rounded-2xl border border-border bg-secondary/40 p-3 sm:p-4 text-xs sm:text-sm">
              <div className="flex items-center justify-between">
                <p className="font-semibold text-foreground">{defaultAddress.fullName}</p>
                <span className="text-muted-foreground text-xs">{defaultAddress.phone}</span>
              </div>
              <p className="text-muted-foreground leading-relaxed pt-0.5">
                {defaultAddress.street}, {defaultAddress.city}, {defaultAddress.state},{" "}
                {defaultAddress.country || "Nigeria"}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Manual New Address Inputs */}
      {effectiveAddressMode === "new" && (
        <div className="space-y-3 sm:space-y-4">
          {hasDefaultAddress && (
            <p className="text-xs font-medium text-muted-foreground">
              Enter destination details for this order:
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
            <div className="sm:col-span-2">
              <FormInput
                name="fullName"
                autoComplete="shipping name"
                label="Full Name"
                placeholder="John Doe"
              />
            </div>

            <FormInput
              name="phone"
              autoComplete="shipping tel"
              label="Phone Number"
              placeholder="+2349064786655"
            />

            <FormInput
              name="city"
              autoComplete="shipping address-level2"
              label="City"
              placeholder="Lagos"
            />

            <div className="sm:col-span-2">
              <FormInput
                name="street"
                autoComplete="shipping street-address"
                label="Street Address"
                placeholder="123 Admiralty Way, Lekki Phase 1"
              />
            </div>

            <FormInput
              name="state"
              autoComplete="shipping address-level1"
              label="State"
              placeholder="Lagos State"
            />

            <FormInput
              name="country"
              autoComplete="shipping country-name"
              label="Country"
              placeholder="Nigeria"
            />
          </div>

          <div className="pt-1.5">
            <label
              htmlFor="save-default-address-checkbox"
              className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
            >
              <input
                id="save-default-address-checkbox"
                name="saveAsDefault"
                type="checkbox"
                checked={saveAsDefault}
                onChange={(e) => setSaveAsDefault(e.target.checked)}
                className="h-4 w-4 rounded accent-primary cursor-pointer"
              />
              <span>Save as my default shipping address</span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
