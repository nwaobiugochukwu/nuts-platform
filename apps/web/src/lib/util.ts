import { type ClassValue,clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatPrice(amount: number, currency = "NGN"): string {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

/**
 * Every date shown to people is written in the platform's own timezone (Lagos), not the viewer's
 * or the server's. The server renders pages in UTC and a browser in its owner's zone, so a
 * timestamp near midnight read "Aug 23" in one and "Aug 24" in the other, and React reported a
 * hydration mismatch. One fixed zone makes server and browser agree, and matches the calendar
 * the analytics already use.
 */
export const DISPLAY_TIME_ZONE = "Africa/Lagos";

type DateInput = string | Date | number | undefined | null;

function toValidDate(date: DateInput): Date | null {
  if (!date) return null;
  const d = typeof date === "string" || typeof date === "number" ? new Date(date) : date;
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "24 August 2026". */
export function formatDate(date: DateInput): string {
  const d = toValidDate(date);
  if (!d) return "—";
  try {
    return new Intl.DateTimeFormat("en-NG", {
      year: "numeric",
      month: "long",
      day: "numeric",
      timeZone: DISPLAY_TIME_ZONE,
    }).format(d);
  } catch {
    return "—";
  }
}

/** "Aug 24, 2026". */
export function formatShortDate(date: DateInput): string {
  const d = toValidDate(date);
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: DISPLAY_TIME_ZONE,
  }).format(d);
}

/** A date and time, for example "24 Aug 2026, 00:30". `long` spells the month out. */
export function formatDateTime(date: DateInput, style: "medium" | "long" = "medium"): string {
  const d = toValidDate(date);
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-NG", {
    dateStyle: style,
    timeStyle: "short",
    timeZone: DISPLAY_TIME_ZONE,
  }).format(d);
}

export function truncate(str: string, length: number): string {
  if (str.length <= length) return str;
  return str.slice(0, length) + "...";
}

export function getInitials(firstName = "", lastName = ""): string {
  return `${firstName.charAt(0)}${lastName.charAt(0)}`.toUpperCase();
}
