import { NextRequest, NextResponse } from 'next/server';
import { getOperationsStore, getOperationsOrchestrator, getOperationsRouter } from '@/lib/operations/service';
import { launchMorningDossierPipeline } from '@/lib/operations/pipelines/morning-dossier';
import { OriginChannel } from '@/lib/operations/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const store = getOperationsStore();
    const router = getOperationsRouter();
    const orchestrator = getOperationsOrchestrator();

    const channel: OriginChannel = body.channel || 'MOBILE_WEB';
    const senderId: string = body.senderId || 'session_local';
    const rawInput: string = body.rawInput || body.text || '';
    const isExternalSource = Boolean(body.isExternalSource);

    const routingResult = await router.routeIngress({
      channel,
      senderId,
      rawInput,
      contextPointers: body.contextPointers,
      idempotencyKey: body.idempotencyKey,
      isExternalSource,
    });

    // Check if this is "prepare tomorrow morning" autonomous pipeline
    const clean = rawInput.trim().toLowerCase();
    if (
      routingResult.action === 'ORCHESTRATED_JOB' &&
      routingResult.intent &&
      (clean === 'prepare tomorrow morning' || clean.includes('prepare tomorrow morning'))
    ) {
      const plan = await launchMorningDossierPipeline(routingResult.intent, store, orchestrator);
      return NextResponse.json({
        success: true,
        action: 'PIPELINE_LAUNCHED',
        intent: routingResult.intent,
        plan,
        message: 'Prepare Tomorrow Morning pipeline synthesized and executed through phase 2; awaiting HITL PIN approval for calendar reschedule.',
      });
    }

    return NextResponse.json({
      success: true,
      ...routingResult,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Ingress error' }, { status: 500 });
  }
}
