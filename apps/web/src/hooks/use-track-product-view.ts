"use client";

import { analyticsEventService } from "@/api";
import {
  createRecommendationRequestId,
  getRecommendationSessionId,
  getRecommendationVisitorId,
} from "@/lib/recommendation-session";
import { useEffect, useRef } from "react";

interface Options {
  productId?: string;
  isAuthInitialized: boolean;
  isAuthenticated: boolean;
  canPurchase: boolean;
  /** Part of the effect's dependencies: a view that failed is tried again once the shopper signs in or out. */
  userId?: string;
}

/**
 * Tells the server once that this product was viewed. Each product page visit gets one event id, so
 * a retry (up to three tries, with a growing pause) can never count the same view twice.
 */
export function useTrackProductView({
  productId,
  isAuthInitialized,
  isAuthenticated,
  canPurchase,
  userId,
}: Options) {
  const trackedProductViewRef = useRef<{
    productId: string;
    eventId: string;
    status: "idle" | "pending" | "failed" | "accepted";
  } | null>(null);

  useEffect(() => {
    if (!productId || !isAuthInitialized) return;
    let trackedView = trackedProductViewRef.current;
    if (!trackedView || trackedView.productId !== productId) {
      trackedView = {
        productId,
        eventId: createRecommendationRequestId(),
        status: "idle",
      };
      trackedProductViewRef.current = trackedView;
    }
    if (
      !trackedView.eventId ||
      trackedView.status === "pending" ||
      trackedView.status === "accepted"
    ) {
      return;
    }

    const visitorId = getRecommendationVisitorId();
    const sessionId = getRecommendationSessionId();
    if (!sessionId) return;

    trackedView.status = "pending";
    const eventId = trackedView.eventId;
    const view = trackedView;
    void (async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await analyticsEventService.trackProductView(
            productId,
            eventId,
            sessionId,
            isAuthenticated && canPurchase,
            visitorId,
          );
          view.status = "accepted";
          // Recommendation shelves are refreshed centrally by
          // analyticsEventService.trackProductView once the view is accepted.
          return;
        } catch {
          if (attempt === 2) {
            view.status = "failed";
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
        }
      }
    })();
  }, [productId, isAuthInitialized, isAuthenticated, canPurchase, userId]);
}
