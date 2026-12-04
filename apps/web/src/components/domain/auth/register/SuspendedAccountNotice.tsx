"use client";

import { Button } from "@/components/ui/button";
import { ShieldAlert } from "lucide-react";
import type { SuspendedAccountInfo } from "./register.model";

/** Shown instead of the sign-up form when the Google account used is suspended. */
export function SuspendedAccountNotice({
  info,
  onDismiss,
}: {
  info: SuspendedAccountInfo;
  onDismiss: () => void;
}) {
  return (
    <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 space-y-4 animate-in fade-in-0 duration-300">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/20 text-rose-600 dark:text-rose-400">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <div className="flex-1 space-y-1">
          <h3 className="text-sm font-bold text-foreground">
            Account Suspended
          </h3>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Access for <strong className="text-foreground">{info.email}</strong> is temporarily suspended by platform administration.
          </p>
        </div>
      </div>

      <div className="rounded-xl border border-rose-500/20 bg-background/50 p-3.5 space-y-2 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <span className="text-muted-foreground font-medium">Suspension Reason:</span>
          <span className="font-semibold text-foreground text-right">{info.reason}</span>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <span className="text-muted-foreground font-medium">Duration:</span>
          <span className="font-semibold text-rose-600 dark:text-rose-400 text-right">
            {info.suspendedUntil
              ? `Suspended until ${new Date(info.suspendedUntil).toLocaleString(undefined, {
                  dateStyle: "medium",
                  timeStyle: "short",
                })}`
              : "Indefinite (Subject to manual review)"}
          </span>
        </div>
      </div>

      <p className="text-xs text-muted-foreground leading-relaxed">
        If your suspension has an expiration date, your account will be restored automatically when the period concludes. For appeals, please contact support.
      </p>

      <div className="flex flex-col sm:flex-row gap-2 pt-1">
        <Button
          type="button"
          variant="outline"
          className="w-full text-xs font-semibold rounded-xl h-9"
          onClick={() => onDismiss()}
        >
          Dismiss & Try Another Account
        </Button>
        <Button
          type="button"
          asChild
          className="w-full text-xs font-semibold rounded-xl h-9 bg-primary text-primary-foreground hover:bg-primary/90"
        >
          <a href="mailto:support@nutscommerce.com?subject=Account%20Suspension%20Inquiry">
            Contact Support
          </a>
        </Button>
      </div>
    </div>
  );
}
