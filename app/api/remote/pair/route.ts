import { sameOriginMutationGuard } from "@/lib/security/request";
import {
  handlePairByPin,
  handlePairConsume,
  MAX_PAIR_BODY_BYTES,
} from "@/lib/security/pair-exchange";

export const runtime = "nodejs";

/**
 * POST /api/remote/pair — device pairing exchange (pair_by_pin, pair_consume).
 *
 * Reachable from unpaired LAN and tunnel devices by design: the edge proxy
 * exempts this prefix from the session gate because every accepted request
 * must still present a live pairing credential (6-digit PIN with a 5-attempt
 * lockout, or a 256-bit pairing token bound to its pairingId) that the
 * loopback dashboard minted minutes earlier. This route never grants admin,
 * never initiates challenges, and never proxies arbitrary actions.
 */
export async function POST(request: Request) {
  const guard = sameOriginMutationGuard(request);
  if (guard) return guard;

  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ ok: false, error: "Content-Type must be application/json." }, { status: 415 });
  }

  const raw = await request.text();
  if (raw.length > MAX_PAIR_BODY_BYTES) {
    return Response.json({ ok: false, error: "Request payload too large." }, { status: 413 });
  }

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body." }, { status: 400 });
  }

  const action = String(body.action || "").trim();
  if (action === "pair_by_pin") return handlePairByPin(request, body);
  if (action === "pair_consume") return handlePairConsume(request, body);

  return Response.json({ ok: false, error: "Unsupported pairing action. Valid: pair_by_pin, pair_consume." }, { status: 400 });
}

export function GET() {
  return Response.json({ ok: false, error: "Method not allowed." }, { status: 405 });
}
