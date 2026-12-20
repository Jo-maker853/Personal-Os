import { NextRequest, NextResponse } from 'next/server';
import { getOperationsStore } from '@/lib/operations/service';
import { MemoryCategory } from '@/lib/operations/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  try {
    const store = getOperationsStore();
    const url = new URL(req.url);
    const view = url.searchParams.get('view') || 'all';

    // Check approval TTLs
    store.checkApprovalExpiry();

    if (view === 'today') {
      return NextResponse.json({ today: store.getTodayOperationalSummary() });
    }

    if (view === 'command') {
      return NextResponse.json({
        plans: store.listRecentPlans(10),
        pendingApprovals: store.listPendingApprovals(),
      });
    }

    if (view === 'memory') {
      const category = (url.searchParams.get('category') || undefined) as MemoryCategory | undefined;
      const search = url.searchParams.get('search') || undefined;
      return NextResponse.json({ memory: store.queryMemory(category, search) });
    }

    if (view === 'automations') {
      return NextResponse.json({
        automations: store.listAutomations(),
        panicActive: store.isPanicActive(),
      });
    }

    if (view === 'evidence') {
      const jobId = url.searchParams.get('jobId') || undefined;
      const chainVerification = store.verifyAuditLogChain();
      return NextResponse.json({
        evidence: store.listEvidence(jobId),
        auditLog: store.getAuditLog(50),
        chainVerification,
      });
    }

    if (view === 'remote') {
      return NextResponse.json({ devices: store.listDevices() });
    }

    // Default 'all'
    return NextResponse.json({
      today: store.getTodayOperationalSummary(),
      command: {
        plans: store.listRecentPlans(10),
        pendingApprovals: store.listPendingApprovals(),
      },
      memory: store.queryMemory(),
      automations: {
        workflows: store.listAutomations(),
        panicActive: store.isPanicActive(),
      },
      evidence: {
        artifacts: store.listEvidence(),
        auditLog: store.getAuditLog(30),
        chainVerification: store.verifyAuditLogChain(),
      },
      remote: {
        devices: store.listDevices(),
      },
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Failed to fetch operational view state' }, { status: 500 });
  }
}
