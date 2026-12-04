"use client";

import { useNotificationPreferences } from "@/hooks/use-notification-preferences";
import { usePushNotifications } from "@/hooks/use-push-notifications";
import { BRAVE_PUSH_SETTINGS_URL, decidePushPrompt, nextPromptDelayMs } from "@/lib/push-support";
import { useAuthStore } from "@/zustand/auth";
import { Bell, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

const PROMPT_STATE_KEY = "nuts_push_prompt_v2";
const PUSH_DISABLED_KEY = "nuts_push_disabled";
/** Long enough for the page to paint, short enough to read as "when I arrive". */
const SHOW_DELAY_MS = 1500;

interface PromptState {
  dismissals: number;
  lastDismissedAt: number;
}

function readPromptState(): PromptState {
  try {
    const raw = window.localStorage.getItem(PROMPT_STATE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<PromptState>) : null;
    return {
      dismissals: Number(parsed?.dismissals) || 0,
      lastDismissedAt: Number(parsed?.lastDismissedAt) || 0,
    };
  } catch {
    return { dismissals: 0, lastDismissedAt: 0 };
  }
}

function writePromptState(state: PromptState) {
  try {
    window.localStorage.setItem(PROMPT_STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage blocked: the dialog simply comes back on the next visit.
  }
}

function snoozeActive(): boolean {
  const { dismissals, lastDismissedAt } = readPromptState();
  const delay = nextPromptDelayMs(dismissals);
  return delay !== null && delay > 0 && Date.now() - lastDismissedAt < delay;
}

function optedOutOnThisDevice(): boolean {
  try {
    return window.localStorage.getItem(PUSH_DISABLED_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * The centred "Turn on notifications" dialog shown when a signed-in person arrives.
 *
 * Push is on by default for everyone, but a browser only allows it after the person agrees in its
 * own one-shot dialog, and a refusal there is permanent. So this friendly dialog comes first and
 * the browser dialog opens only from its "Allow notifications" button (a real click, which
 * browsers such as Brave require). "Not now" snoozes it with backoff (3 days, 2 weeks, 2 months).
 *
 * When background push cannot work (Brave with Google push off) the dialog says so, shows the fix,
 * and still offers alerts while NUTS is open.
 */
export function PushNotificationHost() {
  const { support, permission, isSubscribed, subscribe, allowInPageNotifications, isLoading } =
    usePushNotifications();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const { preferences } = useNotificationPreferences();
  const [ready, setReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const primaryRef = useRef<HTMLButtonElement>(null);

  // Read from storage while rendering (this component draws nothing until its timer fires, so
  // there is no server/client mismatch). `dismissed` re-runs the read after "Not now".
  const snoozed = useMemo(() => typeof window !== "undefined" && snoozeActive(), [dismissed]); // eslint-disable-line react-hooks/exhaustive-deps
  const optedOut = useMemo(() => typeof window !== "undefined" && optedOutOnThisDevice(), [isAuthenticated, isSubscribed]); // eslint-disable-line react-hooks/exhaustive-deps

  const kind = decidePushPrompt({
    isAuthenticated,
    support,
    permission,
    isSubscribed,
    optedOutOnDevice: optedOut,
    preferenceOff: preferences?.pushEnabled === false,
    snoozed: snoozed || dismissed,
    hasNotificationApi: typeof window !== "undefined" && "Notification" in window,
  });

  useEffect(() => {
    if (kind === "none") return;
    const timer = window.setTimeout(() => setReady(true), SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [kind]);

  const open = kind !== "none" && ready;

  const snooze = () => {
    const { dismissals } = readPromptState();
    writePromptState({ dismissals: dismissals + 1, lastDismissedAt: Date.now() });
    setDismissed(true);
  };

  useEffect(() => {
    if (!open) return;
    primaryRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") snooze();
    };
    window.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
    // `snooze` only touches storage and state setters, so it is safe to leave out.
  }, [open]);

  if (!open) return null;

  const enable = async () => {
    const ok = kind === "limited" ? await allowInPageNotifications() : await subscribe({ silent: false });
    // Granted, or answered "Block" in the browser dialog: either way we are done asking.
    if (ok || (typeof Notification !== "undefined" && Notification.permission !== "default")) {
      setDismissed(true);
    }
  };

  const copySettingsAddress = () => {
    void navigator.clipboard
      ?.writeText(BRAVE_PUSH_SETTINGS_URL)
      .then(() => toast.success("Copied. Paste it into a new tab."))
      .catch(() => toast.error("Could not copy the address."));
  };

  const limited = kind === "limited" && support?.status === "unsupported" ? support : null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Not now"
        tabIndex={-1}
        onClick={snooze}
        className="absolute inset-0 cursor-default bg-black/50 backdrop-blur-sm animate-in fade-in duration-200"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="push-dialog-title"
        aria-describedby="push-dialog-description"
        className="relative max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-2xl animate-in fade-in zoom-in-95 duration-200 sm:max-w-md sm:p-6"
      >
        <button
          type="button"
          onClick={snooze}
          className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label="Not now"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex flex-col items-center text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <Bell className="h-7 w-7" />
          </div>
          <h2 id="push-dialog-title" className="mt-4 text-lg font-semibold text-foreground">
            Stay in the loop
          </h2>
          <p id="push-dialog-description" className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {limited
              ? "Get alerts for orders, deliveries and payments while NUTS is open."
              : "Get instant alerts for orders, deliveries, payments and offers, even when NUTS isn’t open."}{" "}
            You can change this anytime in notification preferences.
          </p>
        </div>

        {limited && (
          <div className="mt-4 space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-left text-xs text-muted-foreground">
            <p>{limited.message}</p>
            {limited.steps.length > 0 && (
              <ol className="list-decimal space-y-1 pl-5">
                {limited.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            )}
            {limited.reason === "brave-push-disabled" && (
              <button
                type="button"
                onClick={copySettingsAddress}
                className="inline-flex h-9 items-center rounded-lg border border-border bg-card px-3 font-mono text-[11px] font-semibold text-foreground hover:bg-secondary"
              >
                Copy {BRAVE_PUSH_SETTINGS_URL}
              </button>
            )}
          </div>
        )}

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={snooze}
            className="h-11 rounded-xl px-4 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            Not now
          </button>
          <button
            ref={primaryRef}
            type="button"
            disabled={isLoading}
            onClick={() => void enable()}
            className="h-11 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {isLoading ? "Turning on…" : limited ? "Allow while NUTS is open" : "Allow notifications"}
          </button>
        </div>
      </div>
    </div>
  );
}
