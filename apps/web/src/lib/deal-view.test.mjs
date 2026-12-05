import assert from "node:assert/strict";
import test from "node:test";

import { safeDealForSignedInViewer, safeDealsForSignedInViewer } from "./deal-view.ts";

const offer = (over) => ({
  id: "o", code: "X", type: "PERCENTAGE", value: 10, scope: "PLATFORM", minOrderAmount: 0,
  estimatedSavings: 100, dealPrice: 900, isApplicable: true, minOrderShortfall: 0,
  isFirstOrderOnly: false, ...over,
});

test("first-order offers are dropped and the best offer is picked again from what is left", () => {
  const deal = {
    productId: "p",
    bestDiscount: { ...offer({ id: "first", code: "FIRST", estimatedSavings: 300, dealPrice: 700, isFirstOrderOnly: true }) },
    unlockableDiscount: null,
    allVouchers: [
      offer({ id: "first", code: "FIRST", estimatedSavings: 300, dealPrice: 700, isFirstOrderOnly: true }),
      offer({ id: "ok", code: "OK", estimatedSavings: 100, dealPrice: 900 }),
    ],
  };
  const safe = safeDealForSignedInViewer(deal);
  assert.deepEqual(safe.allVouchers.map((v) => v.id), ["ok"]);
  assert.equal(safe.bestDiscount.id, "ok");
  assert.equal(safe.bestDiscount.dealPrice, 900);
});

test("the nearest-to-unlock offer is picked again too", () => {
  const deal = {
    productId: "p",
    bestDiscount: null,
    unlockableDiscount: offer({ id: "first-far", isApplicable: false, isFirstOrderOnly: true, minOrderShortfall: 100 }),
    allVouchers: [
      offer({ id: "first-far", isApplicable: false, isFirstOrderOnly: true, minOrderShortfall: 100 }),
      offer({ id: "near", isApplicable: false, minOrderAmount: 5000, minOrderShortfall: 800 }),
    ],
  };
  const safe = safeDealForSignedInViewer(deal);
  assert.equal(safe.unlockableDiscount.id, "near");
  assert.equal(safe.unlockableDiscount.minOrderShortfall, 800);
});

test("with no first-order offers nothing changes for the customer", () => {
  const deal = { productId: "p", bestDiscount: offer({ id: "a" }), unlockableDiscount: null, allVouchers: [offer({ id: "a" })] };
  const safe = safeDealForSignedInViewer(deal);
  assert.deepEqual(safe.allVouchers.map((v) => v.id), ["a"]);
  assert.equal(safe.bestDiscount.id, "a");
});

test("a card's deal (no list) drops a first-order deal and keeps any other", () => {
  assert.equal(safeDealForSignedInViewer({ productId: "p", bestDiscount: offer({ isFirstOrderOnly: true }), unlockableDiscount: null }).bestDiscount, null);
  assert.equal(safeDealForSignedInViewer({ productId: "p", bestDiscount: offer({ id: "keep" }), unlockableDiscount: null }).bestDiscount.id, "keep");
});

test("a whole shelf is handled product by product", () => {
  const safe = safeDealsForSignedInViewer({
    a: { productId: "a", bestDiscount: offer({ isFirstOrderOnly: true }), unlockableDiscount: null },
    b: { productId: "b", bestDiscount: offer({ id: "b1" }), unlockableDiscount: null },
  });
  assert.equal(safe.a.bestDiscount, null);
  assert.equal(safe.b.bestDiscount.id, "b1");
});
