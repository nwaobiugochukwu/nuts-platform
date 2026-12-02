import assert from "node:assert/strict";
import test from "node:test";

import { checkoutIntentKey } from "./checkout-intent.ts";
import { createIntentIds } from "./intent-id.ts";

const address = { fullName: "Ada Obi", phone: "08012345678", street: "1 Marina", city: "Lagos", state: "Lagos" };
const items = [
  { id: "i1", quantity: 2, price: 5000 },
  { id: "i2", quantity: 1, price: 1200 },
];

test("the same checkout always gives the same intent, whatever the order of items and vouchers", () => {
  const a = checkoutIntentKey({ shippingAddress: address, discountCodes: ["B2", "a1"] }, items);
  const b = checkoutIntentKey({ shippingAddress: address, discountCodes: ["A1", "b2"] }, [...items].reverse());
  assert.equal(a, b);
});

test("the legacy single code and the codes list describe the same voucher", () => {
  const a = checkoutIntentKey({ shippingAddress: address, discountCode: "SAVE10" }, items);
  const b = checkoutIntentKey({ shippingAddress: address, discountCodes: ["save10"] }, items);
  assert.equal(a, b);
});

test("a different address, quantity, price, item or voucher is a different intent", () => {
  const base = checkoutIntentKey({ shippingAddress: address }, items);
  assert.notEqual(base, checkoutIntentKey({ shippingAddress: { ...address, street: "2 Marina" } }, items));
  assert.notEqual(base, checkoutIntentKey({ addressId: "addr_1" }, items));
  assert.notEqual(base, checkoutIntentKey({ shippingAddress: address }, [{ ...items[0], quantity: 3 }, items[1]]));
  assert.notEqual(base, checkoutIntentKey({ shippingAddress: address }, [{ ...items[0], price: 5100 }, items[1]]));
  assert.notEqual(base, checkoutIntentKey({ shippingAddress: address }, [items[0]]));
  assert.notEqual(base, checkoutIntentKey({ shippingAddress: address, discountCodes: ["SAVE10"] }, items));
});

test("a retry or double click reuses one Idempotency-Key; a changed cart gets a new one; success resets it", () => {
  let n = 0;
  const intents = createIntentIds(() => `key-${(n += 1)}`);
  const first = intents.forIntent(checkoutIntentKey({ shippingAddress: address }, items));
  const retry = intents.forIntent(checkoutIntentKey({ shippingAddress: address }, items));
  assert.equal(first, "key-1");
  assert.equal(retry, "key-1");

  const changed = intents.forIntent(checkoutIntentKey({ shippingAddress: address }, [items[0]]));
  assert.equal(changed, "key-2");

  intents.done();
  const next = intents.forIntent(checkoutIntentKey({ shippingAddress: address }, [items[0]]));
  assert.equal(next, "key-3");
});
