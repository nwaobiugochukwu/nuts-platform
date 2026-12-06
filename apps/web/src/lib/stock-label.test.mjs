import test from "node:test";
import assert from "node:assert/strict";
import { stockLabel } from "./stock-label.ts";

test("shows the number only when stock is low", () => {
  assert.deepEqual(stockLabel({ stockStatus: "Few items left", stockLeft: 3 }), { kind: "few", text: "Few left (3)", left: 3 });
  assert.deepEqual(stockLabel({ stockStatus: "In stock", stockLeft: null }), { kind: "in", text: "In stock" });
  assert.deepEqual(stockLabel({ stockStatus: "Out of stock" }), { kind: "out", text: "Out of stock" });
});

test("a product that is not for sale reads as out of stock", () => {
  assert.equal(stockLabel({ stockStatus: "Inactive" }).kind, "out");
});

test("falls back to the stock number when the server gave no wording", () => {
  assert.equal(stockLabel({ stock: 0 }).kind, "out");
  assert.equal(stockLabel({ stock: 2 }).text, "Few left (2)");
  assert.equal(stockLabel({ stock: 5 }).text, "Few left (5)");
  assert.equal(stockLabel({ stock: 6 }).text, "In stock");
});

test("uses the product's own low-stock level when given", () => {
  assert.equal(stockLabel({ stock: 8, lowStock: 10 }).text, "Few left (8)");
  assert.equal(stockLabel({ stock: 8, lowStock: 5 }).text, "In stock");
});

test("says 'Few left' without a number rather than a wrong one when the count is unknown", () => {
  assert.deepEqual(stockLabel({ stockStatus: "Few items left" }), { kind: "few", text: "Few left", left: null });
});
