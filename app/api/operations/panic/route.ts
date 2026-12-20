import { NextRequest, NextResponse } from 'next/server';
import { getOperationsStore } from '@/lib/operations/service';
import { operationsBus } from '@/lib/operations/bus';
import { triggerGlobalLockdown, resetGlobalLockdown, isSystemLockedDown, getLockdownMetadata } from '@/lib/security/panic';
import { isControlSameOrigin } from '@/lib/security/control-session';
import { validateRequestSecurity, hasMinimumRole } from '@/lib/security/session';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET: canonical emergency-stop status for the dashboard.
 */
export async function GET() {
  return NextResponse.json({ ok: true, panicActive: isSystemLockedDown(), metadata: getLockdownMetadata() });
}

/**
 * POST: THE canonical panic switch. Engaging it runs the real lockdown
 * (lib/security/panic.triggerGlobalLockdown): every control grant and paired
 * session is revoked, subprocesses are terminated, relays close, and every
 * actuator that consults isSystemLockedDown() refuses to act — in the same
 * transaction as the Operations event store update, so the UI status can never
 * diverge from actual enforcement.
 */
export async function POST(req: NextRequest) {
  // Same-origin dashboard call, or a paired admin session. The panic switch is
  // not an unauthenticated endpoint: anyone able to reach it can halt the host.
  const auth = await validateRequestSecurity(req);
  const sameOrigin = isControlSameOrigin(req);
  const adminPaired = Boolean(auth.authorized && auth.session && hasMinimumRole(auth.session.role, 'admin'));
  if (!sameOrigin && !adminPaired) {
    return NextResponse.json({ error: 'Same-origin or paired admin authorization is required for the panic switch.' }, { status: 403 });
  }

  try {
    const body = await req.json();
    const { action, reason, actor } = body;
    const store = getOperationsStore();

    if (action === 'RESET') {
      // Recovery ceremony: only the local dashboard operator or a paired admin.
      const result = await resetGlobalLockdown(auth.session?.deviceId || actor || 'local-operator');
      store.resetPanicSwitch();
      operationsBus.broadcast('PANIC_STATE_CHANGED', { active: false });
      return NextResponse.json({
        success: true,
        panicActive: false,
        lockdown: result,
        message: 'Emergency stop cleared by authorized operator. Sessions must be re-granted before any device control resumes.',
      });
    }

    const panicReason = reason || 'Emergency stop actuated via Operations';
    const initiatedBy = actor || auth.session?.deviceId || 'OPERATOR';
    const lockdown = await triggerGlobalLockdown(panicReason, initiatedBy);
    store.triggerPanicSwitch(panicReason, initiatedBy);
    operationsBus.broadcast('PANIC_STATE_CHANGED', { active: true, reason: panicReason });

    return NextResponse.json({
      success: true,
      panicActive: true,
      lockdown,
      message: 'EMERGENCY STOP ENGAGED. All device grants and remote sessions are revoked, subprocesses terminated, and every actuator is blocked until an authorized operator recovers the host.',
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Panic endpoint error' }, { status: 500 });
  }
}
