"use client";

import { FormInput } from "@/components/form/FormInput";
import { FormTextarea } from "@/components/form/FormTextarea";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Loader2, MapPin, ShieldCheck } from "lucide-react";
import { useFormContext } from "react-hook-form";
import type { RegisterFormData, Step } from "./register.model";

/** Step 3: the delivery address, then create the account. */
export function RegisterProfileStep({ setActiveStep }: { setActiveStep: (step: Step) => void }) {
  const {
    formState: { isSubmitting },
  } = useFormContext<RegisterFormData>();

  return (
    <div className="space-y-4 animate-in fade-in-50 duration-200">
      <div className="flex items-center justify-between pb-2 border-b border-border/60">
        <div className="flex items-center gap-2 text-sm font-bold text-foreground">
          <MapPin className="h-4 w-4 text-primary" />
          Delivery Destination
        </div>
        <button
          type="button"
          onClick={() => setActiveStep(1)}
          className="text-xs font-semibold text-primary hover:underline"
        >
          Edit Info
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
        <FormInput
          name="shippingAddress.fullName"
          autoComplete="shipping name"
          label="Recipient Full Name"
          placeholder="Jane Doe"
        />
        <FormInput
          name="shippingAddress.phone"
          autoComplete="shipping tel"
          label="Phone Number"
          type="tel"
          placeholder="+234 801 234 5678"
        />
      </div>

      <FormTextarea
        name="shippingAddress.street"
        autoComplete="shipping street-address"
        label="Street Address"
        placeholder="House / Apartment number, street name, landmark"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
        <FormInput
          name="shippingAddress.city"
          autoComplete="shipping address-level2"
          label="City / Town"
          placeholder="Ikeja"
        />
        <FormInput
          name="shippingAddress.state"
          autoComplete="shipping address-level1"
          label="State"
          placeholder="Lagos State"
        />
      </div>

      <FormInput
        name="shippingAddress.country"
        autoComplete="shipping country-name"
        label="Country"
        placeholder="Nigeria"
        disabled
      />

      <div className="flex gap-2.5 pt-3">
        <Button
          type="button"
          variant="outline"
          onClick={() => setActiveStep(2)}
          className="w-1/3 rounded-2xl h-12 text-xs sm:text-sm font-semibold"
        >
          <ArrowLeft className="h-4 w-4 mr-1.5" />
          Back
        </Button>
        <Button
          type="submit"
          disabled={isSubmitting}
          className="w-2/3 rounded-2xl h-12 text-xs sm:text-sm font-bold shadow-sm"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin mr-2" />
              Creating Account...
            </>
          ) : (
            <>
              <ShieldCheck className="h-4 w-4 mr-1.5" />
              Complete Registration
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
