/**
 * Bootstrap token lifecycle: an expired (but unconsumed) QR token must
 * auto-refresh so the dashboard QR never goes dead, while a consumed token
 * stays consumed to preserve the single-use claim state.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { TunnelService } from "../../lib/server/tunnel-service";

test("expired active bootstrap token auto-refreshes with a fresh single-use token", () => {
  const service = TunnelService.getInstance();
  service.simulateUrlAssignment("https://refresh-lane.trycloudflare.com");

  const stale = service.mintBootstrapToken(-1); // immediately expired
  const staleUrl = `https://refresh-lane.trycloudflare.com/api/tunnel/claim?token=${stale.token}`;

  const refreshedUrl = service.getActiveBootstrapUrl();
  assert.ok(refreshedUrl, "an expired token must be replaced, not returned as null");
  assert.notEqual(refreshedUrl, staleUrl, "the refresh must mint a different token");

  const status = service.getStatus();
  assert.ok(status.tokenTtlRemainingMs === null || status.tokenTtlRemainingMs > 0);
  assert.ok((status.tokenExpiresAt || 0) > Date.now(), "the refreshed token must be valid");

  // The stale token was retired by the mint, so the old QR cannot be claimed.
  const staleClaim = service.consumeBootstrapToken(stale.token);
  assert.equal(staleClaim.ok, false, "the expired token must not be claimable");

  service.stopSync();
});

test("a consumed bootstrap token is not auto-refreshed away", () => {
  const service = TunnelService.getInstance();
  service.simulateUrlAssignment("https://claim-lane.trycloudflare.com");

  const token = service.getActiveBootstrapUrl()!.split("token=")[1];
  const claim = service.consumeBootstrapToken(token);
  assert.equal(claim.ok, true);

  assert.equal(
    service.getActiveBootstrapUrl(),
    null,
    "after a successful claim the QR must disappear instead of minting a new token"
  );

  service.stopSync();
});

test("no bootstrap URL is produced without an assigned tunnel", () => {
  const service = TunnelService.getInstance();
  service.stopSync();
  assert.equal(service.getActiveBootstrapUrl(), null);
});
