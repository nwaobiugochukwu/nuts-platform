import test from "node:test";
import assert from "node:assert/strict";
import { signed, stockPoolLabel, stockReasonLabel } from "./stock-reasons.ts";

test("every reason the ledger can record has plain words", () => {
  for (const reason of [
    "OPENING_BALANCE", "LEGACY", "PRODUCT_CREATED", "VENDOR_SET", "ADMIN_ADJUSTMENT", "ORDER_PLACED", "ORDER_CANCELLED",
    "ORDER_EXPIRED", "ORDER_REFUNDED", "STOCK_IN", "COUNT_CORRECTION", "DAMAGE", "LOSS", "FOUND", "RETURN_RESTOCK",
  ]) {
    const label = stockReasonLabel(reason);
    assert.ok(label && label !== reason, reason);
    assert.ok(!label.includes("_"), reason);
  }
});

test("an unknown reason is still readable", () => {
  assert.equal(stockReasonLabel("SOMETHING_NEW"), "something new");
});

test("the pool is named for who is looking", () => {
  assert.equal(stockPoolLabel("NUTS_HOUSE", "vendor"), "NUTS House");
  assert.equal(stockPoolLabel("VENDOR", "vendor"), "With you");
  assert.equal(stockPoolLabel("VENDOR", "admin"), "With the store");
});

test("a change always shows its sign", () => {
  assert.equal(signed(10), "+10");
  assert.equal(signed(-2), "−2");
  assert.equal(signed(0), "0");
});
