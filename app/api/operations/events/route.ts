import { NextRequest } from 'next/server';
import { operationsBus, OperationsEventMessage } from '@/lib/operations/bus';
import { getOperationsStore } from '@/lib/operations/service';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const encoder = new TextEncoder();
  const store = getOperationsStore();

  const stream = new ReadableStream({
    start(controller) {
      // 1. Initial snapshot emit
      const todaySummary = store.getTodayOperationalSummary();
      const initialMsg = `data: ${JSON.stringify({
        type: 'INITIAL_SNAPSHOT',
        payload: {
          today: todaySummary,
          recentPlans: store.listRecentPlans(5),
          pendingApprovals: store.listPendingApprovals(),
          panicActive: store.isPanicActive(),
        },
        timestamp: new Date().toISOString(),
      })}\n\n`;
      controller.enqueue(encoder.encode(initialMsg));

      // 2. Event listener
      const unsubscribe = operationsBus.subscribe((msg: OperationsEventMessage) => {
        try {
          const chunk = `data: ${JSON.stringify(msg)}\n\n`;
          controller.enqueue(encoder.encode(chunk));
        } catch {
          // Client disconnected
        }
      });

      // 3. Heartbeat ping every 15s
      const pingInterval = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`: ping\n\n`));
        } catch {
          clearInterval(pingInterval);
        }
      }, 15000);

      req.signal.addEventListener('abort', () => {
        unsubscribe();
        clearInterval(pingInterval);
        try {
          controller.close();
        } catch {
          // Closed
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
