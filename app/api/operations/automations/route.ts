import { NextRequest, NextResponse } from 'next/server';
import { getOperationsStore } from '@/lib/operations/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  try {
    const store = getOperationsStore();
    return NextResponse.json({
      automations: store.listAutomations(),
      panicActive: store.isPanicActive(),
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const store = getOperationsStore();
    const body = await req.json();
    const { id, state } = body;

    if (!id || !state || !['ACTIVE', 'PAUSED', 'REVOKED'].includes(state)) {
      return NextResponse.json({ error: 'Valid id and state (ACTIVE | PAUSED | REVOKED) required' }, { status: 400 });
    }

    store.toggleCircuitBreaker(id, state);
    return NextResponse.json({ success: true, message: `Circuit breaker for ${id} set to ${state}` });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
