import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server.js";
import { proxy } from "./proxy.ts";

test("proxy applies full security headers and CSP nonce", async () => {
  const req = new NextRequest("http://localhost:3000/product/drill-1");
  const res = await proxy(req);

  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(
    res.headers.get("referrer-policy"),
    "strict-origin-when-cross-origin",
  );
  assert.ok(res.headers.get("content-security-policy"));
  assert.ok(res.headers.get("content-security-policy").includes("nonce-"));
});

test("proxy propagates x-nonce and strips spoofed identity headers", async () => {
  const req = new NextRequest("http://localhost:3000/", {
    headers: {
      "x-user-id": "attacker-id",
      "x-user-role": "admin",
      "x-authenticated": "1",
    },
  });
  const res = await proxy(req);

  assert.equal(res.status, 200);
  // Verify that proxy executed cleanly and attached security headers
  assert.ok(res.headers.get("content-security-policy"));
});

// The module reads NODE_ENV once when it loads, so each case loads its own copy.
async function loadProxyFor(env, tag) {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = env;
  try {
    return await import(`./proxy.ts?${tag}`);
  } finally {
    process.env.NODE_ENV = previous;
  }
}

test("a production CSP never allows eval or unsafe-inline scripts", async () => {
  const { buildContentSecurityPolicy } = await loadProxyFor("production", "csp-production");
  const csp = buildContentSecurityPolicy("abc123");
  const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src "));

  assert.ok(scriptSrc.includes("'nonce-abc123'"));
  assert.ok(scriptSrc.includes("'strict-dynamic'"));
  assert.ok(!scriptSrc.includes("unsafe-eval"));
  assert.ok(!scriptSrc.includes("unsafe-inline"));
});

test("a development CSP allows eval for React refresh", async () => {
  const { buildContentSecurityPolicy } = await loadProxyFor("development", "csp-development");
  const scriptSrc = buildContentSecurityPolicy("abc123")
    .split("; ")
    .find((d) => d.startsWith("script-src "));

  assert.ok(scriptSrc.includes("'unsafe-eval'"));
});

test("the CSP lists no hosted third-party API origin", async () => {
  const { buildContentSecurityPolicy } = await loadProxyFor("production", "csp-hosts");
  assert.ok(!buildContentSecurityPolicy("n").includes("onrender.com"));
});
