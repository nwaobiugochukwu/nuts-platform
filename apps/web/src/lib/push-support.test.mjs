import assert from "node:assert/strict";
import test from "node:test";

import { detectPushSupport, explainSubscribeError, isExpectedSubscribeError, nextPromptDelayMs } from "./push-support.ts";

const base = {
  isSecureContext: true,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120",
  isBrave: false,
  isStandalone: false,
};

test("a normal modern browser is supported", () => {
  assert.equal(detectPushSupport(base).status, "supported");
});

test("Brave without Google push explains how to turn it on", () => {
  const r = detectPushSupport({ ...base, hasPushManager: false, isBrave: true });
  assert.equal(r.status, "unsupported");
  assert.equal(r.reason, "brave-push-disabled");
  assert.match(r.steps.join(" "), /brave:\/\/settings\/privacy/);
});

test("iPhone Safari outside the Home Screen asks to install", () => {
  const r = detectPushSupport({
    ...base,
    hasPushManager: false,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1",
  });
  assert.equal(r.reason, "ios-install-required");
  assert.equal(
    detectPushSupport({ ...base, userAgent: "iPhone Safari", isStandalone: true }).status,
    "supported",
  );
});

test("an insecure page is called out first", () => {
  assert.equal(detectPushSupport({ ...base, isSecureContext: false }).reason, "insecure-context");
});

test("a browser with no push API is plainly unsupported", () => {
  assert.equal(detectPushSupport({ ...base, hasPushManager: false }).reason, "no-push-api");
});

test("subscribe failures get a useful explanation", () => {
  const abort = Object.assign(new Error("Registration failed - push service error"), { name: "AbortError" });
  assert.match(explainSubscribeError(abort, { isBrave: true }), /Brave/);
  assert.match(explainSubscribeError(abort, { isBrave: false }), /VPN or firewall/);
  const denied = Object.assign(new Error("x"), { name: "NotAllowedError" });
  assert.match(explainSubscribeError(denied, { isBrave: false }), /blocked/);
});

test("the prompt backs off after each dismissal", () => {
  const day = 24 * 60 * 60 * 1000;
  assert.equal(nextPromptDelayMs(0), 0);
  assert.equal(nextPromptDelayMs(1), 3 * day);
  assert.equal(nextPromptDelayMs(2), 14 * day);
  assert.equal(nextPromptDelayMs(9), 60 * day);
});

test("browser and network push failures are expected, app errors are not", () => {
  assert.equal(isExpectedSubscribeError(Object.assign(new Error("Registration failed - push service error"), { name: "AbortError" })), true);
  assert.equal(isExpectedSubscribeError(Object.assign(new Error("denied"), { name: "NotAllowedError" })), true);
  assert.equal(isExpectedSubscribeError(new TypeError("x is undefined")), false);
});

import { decidePushPrompt } from "./push-support.ts";

const prompt = {
  isAuthenticated: true,
  support: { status: "supported" },
  permission: "default",
  isSubscribed: false,
  optedOutOnDevice: false,
  preferenceOff: false,
  snoozed: false,
  hasNotificationApi: true,
};
const unsupported = (reason) => ({ status: "unsupported", reason, label: "x", message: "x", steps: [] });

test("a signed-in visitor with undecided permission is asked to allow notifications", () => {
  assert.equal(decidePushPrompt(prompt), "allow");
});

for (const [name, patch] of [
  ["a guest", { isAuthenticated: false }],
  ["a browser still being checked", { support: null }],
  ["permission already granted", { permission: "granted" }],
  ["permission already denied", { permission: "denied" }],
  ["a device that is already subscribed", { isSubscribed: true }],
  ["a device the user switched off", { optedOutOnDevice: true }],
  ["push switched off in preferences", { preferenceOff: true }],
  ["a snoozed prompt", { snoozed: true }],
]) {
  test(`${name} is not asked`, () => {
    assert.equal(decidePushPrompt({ ...prompt, ...patch }), "none");
  });
}

test("Brave with Google push off gets the limited dialog that explains the fix", () => {
  assert.equal(decidePushPrompt({ ...prompt, support: unsupported("brave-push-disabled") }), "limited");
});

test("an unfixable browser or an insecure page is not asked", () => {
  assert.equal(decidePushPrompt({ ...prompt, support: unsupported("no-push-api") }), "none");
  assert.equal(decidePushPrompt({ ...prompt, support: unsupported("insecure-context") }), "none");
});

test("iOS outside the Home Screen app has no Notification API, so it is not asked", () => {
  assert.equal(
    decidePushPrompt({ ...prompt, support: unsupported("ios-install-required"), hasNotificationApi: false }),
    "none",
  );
});
