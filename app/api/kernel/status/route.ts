import { NextResponse } from "next/server";
import { getKernelPulse } from "@/lib/server/kernel";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/kernel/status
 * Read-only operator pulse for dashboards, local automations, and diagnostics.
 */
export async function GET() {
  try {
    return NextResponse.json({ ok: true, pulse: getKernelPulse() });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Kernel status unavailable.",
      },
      { status: 503 },
    );
  }
}
