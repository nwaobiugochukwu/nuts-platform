"use client";

import { getApiBaseUrl } from "@/api/core/client";
import { toWebVitalPayload } from "@/lib/web-vitals-payload";
import { useReportWebVitals } from "next/web-vitals";

/**
 * Sends the page timings the browser measures (largest paint, layout shift, interaction delay, first
 * byte) to the api, which charts them per screen in Grafana. It sends no cookies, no user id and no
 * page contents, and it never gets in the way of the page: a failed report is dropped.
 */
export function WebVitalsReporter() {
  useReportWebVitals((metric) => {
    const payload = toWebVitalPayload(metric, window.location.pathname);
    if (!payload) return;
    const url = `${getApiBaseUrl()}/telemetry/web-vitals`;
    const body = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon?.(url, new Blob([body], { type: "application/json" }))) return;
    } catch {
      // fall through to fetch
    }
    void fetch(url, {
      method: "POST",
      body,
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => undefined);
  });
  return null;
}
