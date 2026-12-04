"use client";

import { Button } from "@/components/ui/button";
import { SegmentedOtpInput } from "@/components/ui/SegmentedOtpInput";
import { ArrowLeft, ArrowRight, Clock, Mail, RefreshCw } from "lucide-react";
import { useFormContext, useWatch } from "react-hook-form";
import type { RegisterFormData, Step } from "./register.model";

interface Props {
  isSendingOtp: boolean;
  isVerifyingOtp: boolean;
  resendTimer: number;
  requestOtpCode: (email: string) => Promise<unknown> | void;
  handleVerifyOtpAndProceed: () => void;
  setActiveStep: (step: Step) => void;
}

/** Step 2: the six-digit code sent to the email address. */
export function RegisterOtpStep({
  isSendingOtp,
  isVerifyingOtp,
  resendTimer,
  requestOtpCode,
  handleVerifyOtpAndProceed,
  setActiveStep,
}: Props) {
  const {
    control,
    setValue,
    formState: { errors },
  } = useFormContext<RegisterFormData>();
  const currentEmail = useWatch({ control, name: "email" });
  const otpCode = useWatch({ control, name: "otpCode" });

  return (
    <div className="space-y-6 text-center animate-in fade-in-50 duration-200 py-2">
      <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
        <Mail className="h-7 w-7" />
      </div>

      <div className="space-y-1">
        <h2 className="text-lg sm:text-xl font-bold text-foreground">
          Check Your Email
        </h2>
        <p className="text-xs sm:text-sm text-muted-foreground max-w-sm mx-auto">
          We sent a 6-digit verification code to{" "}
          <strong className="text-foreground">{currentEmail}</strong>
        </p>
      </div>

      {/* 6-box segmented OTP display */}
      <SegmentedOtpInput
        id="otp-digit-input"
        value={otpCode || ""}
        onChange={(clean) => {
          setValue("otpCode", clean, { shouldValidate: true });
        }}
        error={errors.otpCode?.message}
        autoFocus
      />

      {/* Resend & Edit Email Controls */}
      <div className="flex flex-col sm:flex-row items-center justify-center gap-3 text-xs pt-1">
        <Button
          type="button"
          variant="outline"
          onClick={() => void requestOtpCode(currentEmail)}
          disabled={isSendingOtp || resendTimer > 0}
          className="rounded-xl h-9 text-xs font-semibold px-4 border-border/80"
        >
          {isSendingOtp ? (
            <>
              <RefreshCw className="h-3.5 w-3.5 animate-spin mr-1.5" />
              Dispatching code...
            </>
          ) : resendTimer > 0 ? (
            <>
              <Clock className="h-3.5 w-3.5 mr-1.5 text-amber-500" />
              Resend code in {resendTimer}s
            </>
          ) : (
            <>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Resend Code
            </>
          )}
        </Button>

        <button
          type="button"
          onClick={() => setActiveStep(1)}
          className="text-muted-foreground hover:text-foreground font-medium underline underline-offset-4"
        >
          Wrong email? Edit credentials
        </button>
      </div>

      <div className="flex gap-2.5 pt-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => setActiveStep(1)}
          className="flex-1 rounded-2xl h-11 text-xs sm:text-sm font-semibold"
        >
          <ArrowLeft className="h-4 w-4 mr-1.5" />
          Back
        </Button>
        <Button
          type="button"
          onClick={handleVerifyOtpAndProceed}
          disabled={otpCode?.length !== 6 || isVerifyingOtp}
          className="flex-1 rounded-2xl h-11 text-xs sm:text-sm font-bold shadow-sm"
        >
          {isVerifyingOtp ? (
            <>
              <RefreshCw className="h-4 w-4 animate-spin mr-1.5" />
              Verifying Code...
            </>
          ) : (
            <>
              Continue to Shipping
              <ArrowRight className="h-4 w-4 ml-1.5" />
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
