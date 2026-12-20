import { getDeepWorkMissionDetail, subscribeDeepWork } from "@/lib/server/deep-work-engine";
import { getDatabase } from "@/lib/server/database";
import { listDeepWorkEvents } from "@/lib/server/deep-work-store";

export const runtime = "nodejs";
const FINISHED_STATUSES = new Set(["completed", "failed", "cancelled"]);

export async function GET(request: Request, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  let detail: ReturnType<typeof getDeepWorkMissionDetail>;
  try { detail = getDeepWorkMissionDetail(id); }
  catch { return Response.json({ error: "Mission not found." }, { status: 404 }); }
  const raw = request.headers.get("last-event-id") ?? new URL(request.url).searchParams.get("since") ?? "-1";
  const parsed = Number(raw);
  let cursor = Number.isInteger(parsed) && parsed >= -1 ? parsed : -1;
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsubscribe = () => {};
      const resources: { heartbeat?: ReturnType<typeof setInterval> } = {};
      const send = (payload: string) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(payload)); } catch { cleanup(); }
      };
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(resources.heartbeat);
        unsubscribe();
        request.signal.removeEventListener("abort", cleanup);
        try { controller.close(); } catch { /* Client already disconnected. */ }
      };
      unsubscribe = subscribeDeepWork(id, (row, mission) => {
        if (row.seq > cursor) {
          cursor = row.seq;
          send(`id: ${row.seq}\ndata: ${JSON.stringify(row)}\n\n`);
        }
        send(`data: ${JSON.stringify({ seq: -1, missionId: id, at: Date.now(), event: { type: "task_status", status: mission.status } })}\n\n`);
        if (FINISHED_STATUSES.has(mission.status)) { send("event: close\ndata: {}\n\n"); cleanup(); }
      });
      for (const row of listDeepWorkEvents(getDatabase(), id, cursor, 600)) {
        cursor = row.seq;
        send(`id: ${row.seq}\ndata: ${JSON.stringify(row)}\n\n`);
      }
      if (FINISHED_STATUSES.has(detail.mission.status)) { send("event: close\ndata: {}\n\n"); cleanup(); return; }
      resources.heartbeat = setInterval(() => send(": ping\n\n"), 15_000);
      request.signal.addEventListener("abort", cleanup, { once: true });
      if (request.signal.aborted) cleanup();
    },
    cancel() { cleanup(); },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" } });
}
