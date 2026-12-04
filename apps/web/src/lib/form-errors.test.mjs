import assert from "node:assert/strict";
import test from "node:test";

import { getNestedError } from "./form-errors.ts";

const errors = {
  email: { message: "Enter a valid email" },
  shippingAddress: { street: { message: "Street is required" }, city: { message: "City is required" } },
};

test("finds a top-level field error", () => {
  assert.equal(getNestedError(errors, "email")?.message, "Enter a valid email");
});

test("finds a nested field error by its dotted name", () => {
  assert.equal(getNestedError(errors, "shippingAddress.street")?.message, "Street is required");
});

test("a plain lookup of the dotted name finds nothing: the reason this helper exists", () => {
  assert.equal(errors["shippingAddress.street"], undefined);
});

test("returns undefined for a field with no error or a path that does not exist", () => {
  assert.equal(getNestedError(errors, "shippingAddress.state"), undefined);
  assert.equal(getNestedError(errors, "billing.street"), undefined);
  assert.equal(getNestedError({}, "email"), undefined);
});
