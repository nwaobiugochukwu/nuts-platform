import assert from "node:assert/strict";
import test from "node:test";

import { toWebVitalPayload } from "./web-vitals-payload.ts";

test("milliseconds are rounded and the route is kept", () => {
  assert.deepEqual(toWebVitalPayload({ name: "LCP", value: 1840.6 }, "/product/some-slug"), {
    metric: "LCP",
    value: 1841,
    route: "/product/some-slug",
  });
});

test("layout shift keeps four decimals instead of being rounded to zero", () => {
  assert.equal(toWebVitalPayload({ name: "CLS", value: 0.073456 }, "/").value, 0.0735);
});

test("measurements we do not chart are not sent", () => {
  assert.equal(toWebVitalPayload({ name: "FID", value: 12 }, "/"), null);
  assert.equal(toWebVitalPayload({ name: "Next.js-hydration", value: 12 }, "/"), null);
});

test("nonsense values are not sent", () => {
  assert.equal(toWebVitalPayload({ name: "LCP", value: Number.NaN }, "/"), null);
  assert.equal(toWebVitalPayload({ name: "LCP", value: -5 }, "/"), null);
  assert.equal(toWebVitalPayload({ name: "INP", value: Infinity }, "/"), null);
});

test("a very long address is cut to what the api accepts", () => {
  assert.equal(toWebVitalPayload({ name: "TTFB", value: 100 }, `/${"a".repeat(200)}`).route.length, 64);
});
