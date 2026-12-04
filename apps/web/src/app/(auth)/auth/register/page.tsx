"use client";

import { publicApi } from "@/api/core/client";
import { authService } from "@/api/services/auth";
import type { RegisterResponseDto, VerifyOtpResponseDto } from "@/api/dto/auth";
import { referralService } from "@/api/services/referral";
import { PublicOnlyLayout } from "@/components/domain/auth/PublicOnlyLayout";
import { parseGoogleAuthError } from "@/lib/google-auth-error";
import { safeInternalPath } from "@/lib/safe-internal-path";
import { RegisterCredentialsStep } from "@/components/domain/auth/register/RegisterCredentialsStep";
import { RegisterOtpStep } from "@/components/domain/auth/register/RegisterOtpStep";
import { RegisterProfileStep } from "@/components/domain/auth/register/RegisterProfileStep";
import { registerSchema, type RegisterFormData, type Step, type SuspendedAccountInfo } from "@/components/domain/auth/register/register.model";
import { zodResolver } from "@/lib/zod-resolver";
import { AxiosError } from "axios";
import { UserPlus } from "lucide-react";
import Link from "@/components/navigation/AppLink";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { FormProvider, useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";

function RegisterContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectUrl = safeInternalPath(searchParams.get("redirect"), "/");

  const [activeStep, setActiveStep] = useState<Step>(1);
  const [resendTimer, setResendTimer] = useState(0);
  const [isSendingOtp, setIsSendingOtp] = useState(false);
  const [isVerifyingOtp, setIsVerifyingOtp] = useState(false);
  const [suspendedInfo, setSuspendedInfo] = useState<SuspendedAccountInfo | null>(null);

  // Referral code live-validation state
  const [referralValid, setReferralValid] = useState<boolean | null>(null);
  const [referralError, setReferralError] = useState<string | null>(null);
  const [isValidatingCode, setIsValidatingCode] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const methods = useForm<RegisterFormData>({
    resolver: zodResolver(registerSchema),
    mode: "onTouched",
    defaultValues: {
      firstName: "",
      lastName: "",
      email: "",
      password: "",
      confirmPassword: "",
      otpCode: "",
      referralCode: searchParams.get("ref") ?? "",
      shippingAddress: {
        fullName: "",
        phone: "",
        street: "",
        city: "",
        state: "",
        country: "Nigeria",
      },
    },
  });

  const {
    handleSubmit,
    setValue,
    setError,
    trigger,
    getValues,
  } = methods;

  const currentEmail = useWatch({ control: methods.control, name: "email" });
  const firstName = useWatch({ control: methods.control, name: "firstName" });
  const lastName = useWatch({ control: methods.control, name: "lastName" });
  const watchedReferralCode = useWatch({ control: methods.control, name: "referralCode" });
  const otpCode = useWatch({ control: methods.control, name: "otpCode" });

  const validateCode = useCallback(async (code: string, email: string) => {
    if (!code.trim()) {
      setReferralValid(null);
      setReferralError(null);
      return;
    }
    setIsValidatingCode(true);
    setReferralValid(null);
    setReferralError(null);
    try {
      await referralService.validate(code, email || undefined);
      setReferralValid(true);
      setReferralError(null);
    } catch {
      setReferralValid(false);
      setReferralError("Invalid or unrecognized referral code.");
    } finally {
      setIsValidatingCode(false);
    }
  }, []);

  // Debounced referral code validation
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!watchedReferralCode?.trim()) return;
    debounceRef.current = setTimeout(() => {
      validateCode(watchedReferralCode, currentEmail);
    }, 600);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [watchedReferralCode, currentEmail, validateCode]);

  // Sync shipping full name from Step 1
  useEffect(() => {
    if (firstName || lastName) {
      const combined = `${firstName || ""} ${lastName || ""}`.trim();
      const current = getValues("shippingAddress.fullName");
      if (!current || current === firstName || current === lastName) {
        setValue("shippingAddress.fullName", combined);
      }
    }
  }, [firstName, lastName, getValues, setValue]);

  // Resend OTP countdown
  useEffect(() => {
    if (resendTimer > 0) {
      const interval = setInterval(() => {
        setResendTimer((prev) => prev - 1);
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [resendTimer]);

  // Keep browser tab title synchronized with OTP countdown
  useEffect(() => {
    if (activeStep === 2 && resendTimer > 0) {
      document.title = `(${resendTimer}s) Verify OTP — NUTS`;
    } else if (activeStep === 2) {
      document.title = "Verify OTP — NUTS";
    }
  }, [resendTimer, activeStep]);

  function extractRetryAfter(err: unknown): number | null {
    const axiosErr = err as AxiosError<{
      message?: string;
      retryAfter?: number;
      error?: { retryAfter?: number };
    }>;
    const data = axiosErr?.response?.data;
    if (typeof data?.retryAfter === "number") return data.retryAfter;
    if (typeof data?.error?.retryAfter === "number") return data.error.retryAfter;
    const header = axiosErr?.response?.headers?.["retry-after"];
    if (header && !isNaN(Number(header))) return Number(header);
    const msg = typeof data?.message === "string" ? data.message : "";
    const match = msg.match(/(\d+)\s*(?:second|sec|s)/i);
    if (match && match[1]) return parseInt(match[1], 10);
    return null;
  }

  // Request OTP from API
  async function requestOtpCode(emailToVerify?: string): Promise<boolean> {
    const target = emailToVerify || currentEmail || getValues("email");
    if (!target) {
      toast.error("Please enter your email address first.");
      return false;
    }
    setIsSendingOtp(true);
    try {
      await publicApi.post<VerifyOtpResponseDto>("/auth/otp/request", {
        email: target,
      });
      setResendTimer(60);
      toast.success(`Verification code dispatched to ${target}`);
      return true;
    } catch (err: unknown) {
      const retryAfter = extractRetryAfter(err);
      const msg =
        (err as AxiosError<{ message: string }>)?.response?.data?.message ??
        "Failed to send verification code. Please check your email or try again.";

      const authError = parseGoogleAuthError(err);
      if (authError.isAccountAlreadyExists) {
        toast.info("You already have an account with this email. Please sign in instead.");
        const loginUrl = searchParams.get("redirect")
          ? `/auth/login?redirect=${encodeURIComponent(redirectUrl)}`
          : "/auth/login";
        router.replace(loginUrl);
        return false;
      }

      if (retryAfter && retryAfter > 0) {
        setResendTimer(retryAfter);
        toast.info(msg);
        return true;
      }

      toast.error(msg);
      return false;
    } finally {
      setIsSendingOtp(false);
    }
  }

  // Step 1 -> Step 2
  async function handleProceedToOtp() {
    const isStep1Valid = await trigger([
      "firstName",
      "lastName",
      "email",
      "password",
      "confirmPassword",
    ]);

    if (!isStep1Valid) {
      toast.error("Please fill all required account details before continuing.");
      return;
    }

    const sent = await requestOtpCode(currentEmail);
    if (sent) {
      setActiveStep(2);
    }
  }

  // Step 2 -> Step 3: Server-side OTP Validation before advancing to Shipping
  async function handleVerifyOtpAndProceed() {
    const isOtpValid = await trigger("otpCode");
    if (!isOtpValid) {
      toast.error("Please enter the complete 6-digit verification code.");
      return;
    }

    const emailToUse = currentEmail || getValues("email");
    if (!emailToUse) {
      toast.error("Missing email address. Please return to step 1.");
      setActiveStep(1);
      return;
    }

    setIsVerifyingOtp(true);
    try {
      await authService.verifyRegistrationOtp({
        email: emailToUse,
        otpCode: (otpCode || getValues("otpCode")).trim(),
      });
      toast.success("Verification code confirmed!");
      setActiveStep(3);
    } catch (err: unknown) {
      const axiosErr = err as AxiosError<{ message?: string; error?: { message?: string } }>;
      const msg =
        axiosErr?.response?.data?.message ??
        "Invalid or expired verification code. Please check and try again.";
      setError("otpCode", {
        type: "manual",
        message: msg,
      });
      toast.error(msg);
    } finally {
      setIsVerifyingOtp(false);
    }
  }

  // Step 3 -> Final Submit
  async function onSubmit(data: RegisterFormData) {
    try {
      await publicApi.post<RegisterResponseDto>("/auth/register", {
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email,
        password: data.password,
        otpCode: data.otpCode,
        referralCode: data.referralCode?.trim() || undefined,
        phone: data.shippingAddress.phone,
        shippingAddress: {
          fullName: data.shippingAddress.fullName,
          phone: data.shippingAddress.phone,
          street: data.shippingAddress.street,
          city: data.shippingAddress.city,
          state: data.shippingAddress.state,
          country: data.shippingAddress.country ?? "Nigeria",
        },
      });
      toast.success("Account created successfully! Please sign in.");
      router.push("/auth/login");
    } catch (err: unknown) {
      const authError = parseGoogleAuthError(err);
      if (authError.isAccountAlreadyExists) {
        toast.info("You already have an account with this email. Please sign in instead.");
        const loginUrl = searchParams.get("redirect")
          ? `/auth/login?redirect=${encodeURIComponent(redirectUrl)}`
          : "/auth/login";
        router.replace(loginUrl);
        return;
      }
      const msg =
        (err as AxiosError<{ message: string }>)?.response?.data?.message ??
        "Registration failed. Please check your details and verification code.";
      toast.error(msg);
      if (msg.toLowerCase().includes("otp") || msg.toLowerCase().includes("code")) {
        setActiveStep(2);
      }
    }
  }

  return (
    <div className="w-full space-y-6">
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary shadow-xs">
            <UserPlus className="h-6 w-6" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Create Your Account
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            Sign up to get started with your customer account
          </p>
        </div>

        {/* Wizard Form Card */}
        <div className="rounded-3xl border border-border/80 bg-card p-5 sm:p-8 shadow-sm">
          <FormProvider {...methods}>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
              {/* ─────────────────────────────────────────────────────────────
                  STEP 1: Account Credentials
              ───────────────────────────────────────────────────────────── */}
              {activeStep === 1 && (
                <RegisterCredentialsStep
                  suspendedInfo={suspendedInfo}
                  onSuspended={setSuspendedInfo}
                  onDismissSuspended={() => setSuspendedInfo(null)}
                  referralCode={watchedReferralCode}
                  redirectUrl={redirectUrl}
                  isValidatingCode={isValidatingCode}
                  referralValid={referralValid}
                  referralError={referralError}
                  isSendingOtp={isSendingOtp}
                  handleProceedToOtp={handleProceedToOtp}
                />
              )}

              {/* ─────────────────────────────────────────────────────────────
                  STEP 2: OTP Verification
              ───────────────────────────────────────────────────────────── */}
              {activeStep === 2 && (
                <RegisterOtpStep
                  isSendingOtp={isSendingOtp}
                  isVerifyingOtp={isVerifyingOtp}
                  resendTimer={resendTimer}
                  requestOtpCode={requestOtpCode}
                  handleVerifyOtpAndProceed={handleVerifyOtpAndProceed}
                  setActiveStep={setActiveStep}
                />
              )}

              {/* ─────────────────────────────────────────────────────────────
                  STEP 3: Shipping & Delivery
              ───────────────────────────────────────────────────────────── */}
              {activeStep === 3 && <RegisterProfileStep setActiveStep={setActiveStep} />}
            </form>
          </FormProvider>
        </div>

        {/* Footer */}
        <p className="text-center text-xs sm:text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link
            href="/auth/login"
            className="font-bold text-primary hover:underline underline-offset-4"
          >
            Sign in
          </Link>
        </p>
      </div>
  );
}

export default function RegisterPage() {
  return (
    <PublicOnlyLayout>
      <Suspense
        fallback={
          <div className="w-full max-w-md mx-auto p-8 text-center">
            <div className="h-10 w-32 mx-auto animate-pulse rounded bg-muted/60" />
          </div>
        }
      >
        <RegisterContent />
      </Suspense>
    </PublicOnlyLayout>
  );
}
