/** The measurements the storefront reports (the browser's own performance figures). */
export const REPORTED_WEB_VITALS = ["LCP", "FCP", "INP", "TTFB", "CLS"] as const;
export type ReportedWebVital = (typeof REPORTED_WEB_VITALS)[number];

export interface WebVitalPayload {
  metric: ReportedWebVital;
  value: number;
  route: string;
}

/**
 * What to send to the api for one browser measurement, or `null` for one we do not chart (FID,
 * Next.js's own timings). Milliseconds are rounded; layout shift is a small score, so it keeps
 * four decimals. The route is the page address; the api reduces it to a fixed list of screens.
 */
export function toWebVitalPayload(
  metric: { name: string; value: number },
  pathname: string,
): WebVitalPayload | null {
  if (!(REPORTED_WEB_VITALS as readonly string[]).includes(metric.name)) return null;
  if (!Number.isFinite(metric.value) || metric.value < 0) return null;
  const name = metric.name as ReportedWebVital;
  return {
    metric: name,
    value: name === "CLS" ? Number(metric.value.toFixed(4)) : Math.round(metric.value),
    route: pathname.slice(0, 64),
  };
}
