import assert from "node:assert/strict";
import test from "node:test";
import { sameOriginMutationGuard, isLoopbackRequest } from "../lib/security/request";

function request(method: string, headers: Record<string, string> = {}): Request {
  return new Request("https://os.local/api/computer-use/skills/abc/run", { method, headers });
}

test("same-origin mutating requests pass the guard", () => {
  const req = request("POST", { Origin: "https://os.local", Host: "os.local" });
  assert.equal(sameOriginMutationGuard(req), null);
});

test("cross-origin mutating requests are rejected", () => {
  const req = request("POST", { Origin: "https://evil.example", Host: "os.local" });
  const blocked = sameOriginMutationGuard(req);
  assert.ok(blocked);
  assert.equal(blocked.status, 403);
});

test("read-only methods are never blocked", () => {
  const req = request("GET", { Origin: "https://evil.example", Host: "os.local" });
  assert.equal(sameOriginMutationGuard(req), null);
});

test("requests without an Origin header are left to the network perimeter", () => {
  const req = request("POST", { Host: "os.local" });
  assert.equal(sameOriginMutationGuard(req), null);
});

test("port-mismatched origins count as cross-origin", () => {
  const req = request("POST", { Origin: "https://os.local:8443", Host: "os.local" });
  assert.ok(sameOriginMutationGuard(req));
});

test("malformed origin is rejected", () => {
  const req = request("POST", { Origin: "not a url", Host: "os.local" });
  assert.ok(sameOriginMutationGuard(req));
});

test("loopback detection trusts only the server-stamped socket address", () => {
  // server.mjs stamps the real TCP peer address; that is the only signal.
  assert.equal(
    isLoopbackRequest(request("GET", { "x-agentic-peer-address": "127.0.0.1" })),
    true,
  );
  assert.equal(
    isLoopbackRequest(request("GET", { "x-agentic-peer-address": "::ffff:127.0.0.1" })),
    true,
  );
  assert.equal(
    isLoopbackRequest(request("GET", { "x-agentic-peer-address": "::1" })),
    true,
  );
  assert.equal(
    isLoopbackRequest(request("GET", { "x-agentic-peer-address": "::ffff:192.168.1.20" })),
    false,
  );
  // Forged client headers must never mint local trust...
  assert.equal(
    isLoopbackRequest(
      request("GET", { Host: "localhost:3000", "X-Forwarded-For": "127.0.0.1" }),
    ),
    false,
  );
  // ...and requests without the stamped header are treated as remote.
  assert.equal(isLoopbackRequest(request("GET", { Host: "localhost:3000" })), false);
});
