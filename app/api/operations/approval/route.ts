import { NextRequest, NextResponse } from 'next/server';
import { getOperationsStore, getOperationsOrchestrator } from '@/lib/operations/service';
import { operationsBus } from '@/lib/operations/bus';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { approvalId, pin, action, reason } = body;

    if (!approvalId) {
      return NextResponse.json({ error: 'approvalId is required' }, { status: 400 });
    }

    const store = getOperationsStore();
    const orchestrator = getOperationsOrchestrator();

    if (action === 'REJECT') {
      store.rejectApproval(approvalId, reason || 'Operator rejected via Decision Gate');
      operationsBus.broadcast('APPROVAL_RESOLVED', { approvalId, status: 'REJECTED' });
      return NextResponse.json({
        success: true,
        status: 'REJECTED',
        message: 'Action rejected and halted.',
      });
    }

    if (!pin) {
      return NextResponse.json({ error: 'Cryptographic PIN is required for approval' }, { status: 400 });
    }

    const result = store.evaluateApprovalPIN(approvalId, pin);
    if (result.status === 'APPROVED' && result.approval) {
      operationsBus.broadcast('APPROVAL_RESOLVED', { approvalId, status: 'APPROVED' });

      // Unblock and resume DAG execution
      const plan = await orchestrator.runPlan(result.approval.jobId);

      return NextResponse.json({
        success: true,
        status: 'APPROVED',
        message: result.message,
        plan,
      });
    }

    return NextResponse.json({
      success: false,
      status: result.status,
      message: result.message,
    }, { status: result.status === 'LOCKED_OUT' ? 423 : 403 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Approval evaluation error' }, { status: 500 });
  }
}
