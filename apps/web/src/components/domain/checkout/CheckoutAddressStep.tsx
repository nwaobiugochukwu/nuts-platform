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

      {/* One list of choices: the saved address (shown in full) or somewhere else. */}
      {hasDefaultAddress && defaultAddress && (
        <div role="radiogroup" aria-label="Delivery address" className="mb-4 sm:mb-6 space-y-2.5">
          <AddressOption
            selected={effectiveAddressMode === "default"}
            onSelect={() => setAddressMode("default")}
            title={defaultAddress.fullName || "Saved address"}
            badge="Default"
            aside={defaultAddress.phone}
          >
            {defaultAddress.street}, {defaultAddress.city}, {defaultAddress.state},{" "}
            {defaultAddress.country || "Nigeria"}
          </AddressOption>
          <AddressOption
            selected={effectiveAddressMode === "new"}
            onSelect={() => setAddressMode("new")}
            title="Deliver somewhere else"
          >
            Enter a different address for this order.
          </AddressOption>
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

function AddressOption({
  selected,
  onSelect,
  title,
  badge,
  aside,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  title: string;
  badge?: string;
  aside?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`flex w-full items-start gap-3 rounded-xl border p-3 text-left transition-colors sm:p-4 ${
        selected ? "border-primary bg-primary/5 ring-1 ring-primary" : "border-border bg-card hover:border-primary/50"
      }`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
          selected ? "border-primary" : "border-muted-foreground/50"
        }`}
      >
        {selected && <span className="h-2 w-2 rounded-full bg-primary" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{title}</span>
            {badge && (
              <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                {badge}
              </span>
            )}
          </span>
          {aside && <span className="shrink-0 text-xs text-muted-foreground">{aside}</span>}
        </span>
        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{children}</span>
      </span>
    </button>
  );
}
