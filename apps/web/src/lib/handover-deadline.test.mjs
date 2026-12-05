import test from "node:test";
import assert from "node:assert/strict";
import { dueLabel } from "./handover-deadline.ts";

const now = Date.parse("2026-12-05T12:00:00Z");

test("says how long until a deadline, in hours", () => {
  assert.equal(dueLabel("2026-12-05T17:00:00Z", now), "due in 5 h");
});

test("says how late a missed deadline is", () => {
  assert.equal(dueLabel("2026-12-05T10:00:00Z", now), "2 h late");
});

test("switches to days once it is two days or more", () => {
  assert.equal(dueLabel("2026-12-09T12:00:00Z", now), "due in 4 days");
  assert.equal(dueLabel("2026-12-01T12:00:00Z", now), "4 days late");
});
