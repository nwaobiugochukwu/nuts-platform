"use client";

import { GoogleSignInButton } from "@/components/domain/auth/GoogleSignInButton";
import { parseGoogleAuthError } from "@/lib/google-auth-error";
import { useAuthStore } from "@/zustand/auth";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { SuspendedAccountInfo } from "./register.model";

/** "Sign up with Google" and the "or register with email" divider under it. */
export function GoogleSignUpSection({
  referralCode,
  redirectUrl,
  onSuspended,
}: {
  referralCode?: string;
  redirectUrl: string;
  onSuspended: (info: SuspendedAccountInfo) => void;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const googleAuthenticate = useAuthStore((s) => s.googleAuthenticate);
  const [isSubmitting, setIsSubmitting] = useState(false);

  return (
    <div className="space-y-4">
      <GoogleSignInButton
        mode="signup"
        loading={isSubmitting}
        onSuccess={async (idToken) => {
          try {
            setIsSubmitting(true);
            const code = referralCode?.trim() || undefined;
            await googleAuthenticate(idToken, "user", "signup", {
              referralCode: code,
            });
            toast.success("Welcome to NUTS! Your account is ready.");
            router.push(redirectUrl);
          } catch (err: unknown) {
            const parsed = parseGoogleAuthError(err);
            if (parsed.isAccountAlreadyExists) {
              toast.info("You already have an account with this Google email. Please sign in instead.");
              const loginUrl = searchParams.get("redirect")
                ? `/auth/login?redirect=${encodeURIComponent(redirectUrl)}`
                : "/auth/login";
              router.replace(loginUrl);
              return;
            }
            if (parsed.isSuspended) {
              onSuspended({
                email: "Your Google Account",
                reason: parsed.suspensionInfo?.reason || "Policy violation.",
                suspendedUntil: parsed.suspensionInfo?.suspendedUntil || null,
                message: parsed.message,
              });
              return;
            }
            toast.error(parsed.message);
          } finally {
            setIsSubmitting(false);
          }
        }}
        onError={(msg) => toast.error(msg)}
      />

      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <span className="w-full border-t border-border/60" />
        </div>
        <div className="relative flex justify-center text-xs uppercase">
          <span className="bg-card px-2 text-muted-foreground">or register with email</span>
        </div>
      </div>
    </div>
  );
}
