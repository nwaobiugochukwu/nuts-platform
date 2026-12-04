import assert from "node:assert/strict";
import test from "node:test";

import { formatDate, formatDateTime, formatShortDate } from "./util.ts";

// 23:30 UTC on 23 August is 00:30 on 24 August in Lagos (UTC+1). In UTC this reads "Aug 23"; in
// Lagos "Aug 24". This exact gap was the review-date hydration mismatch.
const nearMidnight = "2026-08-23T23:30:00.000Z";

const withZone = (zone, run) => {
  const previous = process.env.TZ;
  process.env.TZ = zone;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
};

test("a date reads the same on the server and in any browser timezone", () => {
  const zones = ["UTC", "America/Los_Angeles", "Asia/Tokyo", "Africa/Lagos"];
  for (const format of [formatShortDate, formatDate, formatDateTime]) {
    const outputs = new Set(zones.map((zone) => withZone(zone, () => format(nearMidnight))));
    assert.equal(outputs.size, 1, `${format.name} changed with the machine's timezone: ${[...outputs]}`);
  }
});

test("dates are written in Lagos time", () => {
  assert.equal(formatShortDate(nearMidnight), "Aug 24, 2026");
  assert.match(formatDate(nearMidnight), /24 August 2026/);
  assert.match(formatDateTime(nearMidnight), /24 Aug 2026/);
  assert.match(formatDateTime(nearMidnight), /00:30/);
});

test("the long style spells the month out", () => {
  assert.match(formatDateTime(nearMidnight, "long"), /24 August 2026/);
});

test("a missing or invalid date shows a dash instead of throwing", () => {
  for (const bad of [undefined, null, "", "not a date"]) {
    assert.equal(formatShortDate(bad), "—");
    assert.equal(formatDate(bad), "—");
    assert.equal(formatDateTime(bad), "—");
  }
});

test("accepts a Date, a timestamp and an ISO string alike", () => {
  const ms = Date.parse(nearMidnight);
  assert.equal(formatShortDate(new Date(ms)), formatShortDate(ms));
  assert.equal(formatShortDate(ms), formatShortDate(nearMidnight));
});
