"use client";

import { FormInput } from "@/components/form/FormInput";
import { Button } from "@/components/ui/button";
import { ArrowRight, CheckCircle2, Gift, Loader2, RefreshCw, XCircle } from "lucide-react";
import { GoogleSignUpSection } from "./GoogleSignUpSection";
import type { SuspendedAccountInfo } from "./register.model";
import { SuspendedAccountNotice } from "./SuspendedAccountNotice";

interface Props {
  suspendedInfo: SuspendedAccountInfo | null;
  onSuspended: (info: SuspendedAccountInfo) => void;
  onDismissSuspended: () => void;
  referralCode?: string;
  redirectUrl: string;
  isValidatingCode: boolean;
  referralValid: boolean | null;
  referralError: string | null;
  isSendingOtp: boolean;
  handleProceedToOtp: () => void;
}

/** Step 1: name, email, password and the optional referral code. */
export function RegisterCredentialsStep({
  suspendedInfo,
  onSuspended,
  onDismissSuspended,
  referralCode,
  redirectUrl,
  isValidatingCode,
  referralValid,
  referralError,
  isSendingOtp,
  handleProceedToOtp,
}: Props) {
  return (
    <div className="space-y-4 animate-in fade-in-50 duration-200">
      {suspendedInfo ? (
        <SuspendedAccountNotice info={suspendedInfo} onDismiss={onDismissSuspended} />
      ) : (
        <>
          <GoogleSignUpSection referralCode={referralCode} redirectUrl={redirectUrl} onSuspended={onSuspended} />


          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
            <FormInput
              name="firstName"
              label="First Name"
              placeholder="Jane"
              autoComplete="given-name"
            />
            <FormInput
              name="lastName"
              label="Last Name"
              placeholder="Doe"
              autoComplete="family-name"
            />
          </div>
        </>
      )}

      <FormInput
        name="email"
        label="Email Address"
        type="email"
        placeholder="jane@example.com"
        autoComplete="email"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4">
        <FormInput
          name="password"
          label="Password"
          type="password"
          placeholder="Min 8 characters"
          autoComplete="new-password"
        />
        <FormInput
          name="confirmPassword"
          label="Confirm Password"
          type="password"
          placeholder="Repeat password"
          autoComplete="new-password"
        />
      </div>

      <p className="text-[11px] text-muted-foreground leading-relaxed">
        Must include at least 8 characters, uppercase, lowercase, number, and symbol (@$!%*?&#).
      </p>

      {/* Referral Code (Optional) */}
      <div className="space-y-1.5 pt-1">
        <div className="flex items-center justify-between text-xs font-medium">
          <span className="flex items-center gap-1.5 text-foreground">
            <Gift className="h-3.5 w-3.5 text-amber-500" />
            Referral Invite Code (Optional)
          </span>
          {isValidatingCode && (
            <span className="flex items-center gap-1 text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> Checking...
            </span>
          )}
          {!isValidatingCode && referralValid === true && (
            <span className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
              <CheckCircle2 className="h-3.5 w-3.5" /> Valid code
            </span>
          )}
          {!isValidatingCode && referralValid === false && (
            <span className="flex items-center gap-1 text-rose-500 font-semibold">
              <XCircle className="h-3.5 w-3.5" /> Invalid code
            </span>
          )}
        </div>
        <FormInput
          name="referralCode"
          label=""
          placeholder="e.g. NUTS-ABC123"
          className="font-mono uppercase tracking-wider text-sm"
        />
        {referralError && (
          <p className="text-xs text-rose-500">{referralError}</p>
        )}
      </div>

      <Button
        type="button"
        onClick={handleProceedToOtp}
        disabled={isSendingOtp}
        className="w-full rounded-2xl h-12 text-sm font-bold shadow-sm mt-3 flex items-center justify-center gap-2"
      >
        {isSendingOtp ? (
          <>
            <RefreshCw className="h-4 w-4 animate-spin" />
            Dispatching Verification Code...
          </>
        ) : (
          <>
            Continue to Verification
            <ArrowRight className="h-4 w-4" />
          </>
        )}
      </Button>
    </div>
  );
}
