import assert from "node:assert/strict";
import test from "node:test";

import { DEAL_BATCH_MAX_WAIT_MS, DEAL_BATCH_WINDOW_MS, dealBatchDelay } from "./deal-batch-timing.ts";

test("the first id waits only the short window, never the old 400 ms", () => {
  assert.equal(dealBatchDelay(0), DEAL_BATCH_WINDOW_MS);
  assert.ok(dealBatchDelay(0) <= 50);
});

test("ids that keep arriving cannot hold the request back past the maximum wait", () => {
  assert.equal(dealBatchDelay(DEAL_BATCH_MAX_WAIT_MS - 5), 5);
  assert.equal(dealBatchDelay(DEAL_BATCH_MAX_WAIT_MS), 0);
  assert.equal(dealBatchDelay(DEAL_BATCH_MAX_WAIT_MS + 500), 0);
});

test("a clock that appears to run backwards still gives a sensible delay", () => {
  assert.equal(dealBatchDelay(-50), DEAL_BATCH_WINDOW_MS);
});

test("the maximum wait is far below the 1.5 seconds it used to be", () => {
  assert.ok(DEAL_BATCH_MAX_WAIT_MS <= 150);
});
