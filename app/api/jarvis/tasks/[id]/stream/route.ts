import { withControlRequest } from "@/lib/security/control-session";
import { getJarvisTask, subscribeJarvisTask } from "@/lib/server/jarvis-task-engine";
import type { JarvisTaskEventEntry, JarvisTaskRecord } from "@/lib/server/jarvis-task-engine";
import { getJarvisTaskRow, listJarvisTaskEvents } from "@/lib/server/jarvis-task-store";
import { getDatabase } from "@/lib/server/database";

export const runtime = "nodejs";

const FINISHED_STATUSES = new Set(["completed", "failed", "cancelled"]);

/**
 * The task is gone from the in-memory engine (pruned history or a server
 * restart). Replay the durable shadow from SQLite with the same event format
 * and seq ordering, then keep the existing close behavior. Boot recovery has
 * already flipped any orphaned rows to "failed", so replays are terminal.
 */
function replayDurableStream(id: string, since: number): Response {
  let row: ReturnType<typeof getJarvisTaskRow> = null;
  let events: JarvisTaskEventEntry[] = [];
  try {
    const database = getDatabase();
    row = getJarvisTaskRow(database, id);
    if (row) events = listJarvisTaskEvents(database, id, since);
  } catch {
    row = null;
  }
  const durable = row;
  if (!durable) {
    return Response.json({ error: "Task not found." }, { status: 404 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (payload: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(payload));
        } catch {
          closed = true;
        }
      };
      const sendEntry = (entry: JarvisTaskEventEntry) => {
        send(`data: ${JSON.stringify(entry)}\n\n`);
      };

      for (const entry of events) sendEntry(entry);
      if (FINISHED_STATUSES.has(durable.status) && !events.some((e) => e.event.type === "task_status")) {
        // Mirror the live snapshot payload; stepCount comes from the last durable status event.
        let stepCount = 0;
        for (let i = events.length - 1; i >= 0; i -= 1) {
          const event = events[i].event;
          if (event.type === "task_status") {
            stepCount = event.stepCount;
            break;
          }
        }
        send(`data: ${JSON.stringify({ seq: -1, at: Date.now(), event: { type: "task_status", taskId: durable.id, status: durable.status, stepCount } })}\n\n`);
      }

      send("event: close\ndata: {}\n\n");
      closed = true;
      try { controller.close(); } catch {}
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

async function handleStream(request: Request, id: string) {
  const url = new URL(request.url);
  const since = Math.max(-1, Number.parseInt(url.searchParams.get("since") || "0", 10) || 0);

  const existing = getJarvisTask(id);
  if (!existing) {
    return replayDurableStream(id, since);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (payload: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(payload));
        } catch {
          closed = true;
        }
      };
      const sendEntry = (entry: JarvisTaskEventEntry) => {
        send(`data: ${JSON.stringify(entry)}\n\n`);
      };
      const sendSnapshot = (record: JarvisTaskRecord) => {
        send(`data: ${JSON.stringify({ seq: -1, at: Date.now(), event: { type: "task_status", taskId: record.id, status: record.status, stepCount: record.stepCount } })}\n\n`);
      };

      // Replay buffered events past `since`, then attach live.
      for (const entry of existing.events) {
        if (entry.seq >= since) sendEntry(entry);
      }
      if (FINISHED_STATUSES.has(existing.status) && !existing.events.some((e) => e.seq >= since && e.event.type === "task_status")) {
        sendSnapshot(existing);
      }

      if (FINISHED_STATUSES.has(existing.status)) {
        send("event: close\ndata: {}\n\n");
        closed = true;
        controller.close();
        return;
      }

      const unsubscribe = subscribeJarvisTask(id, (entry, snap) => {
        if (entry.seq >= since && entry.seq >= 0) sendEntry(entry);
        else sendSnapshot(snap);
        if (FINISHED_STATUSES.has(snap.status)) {
          // Let the final status flush before closing.
          setTimeout(() => {
            if (closed) return;
            send("event: close\ndata: {}\n\n");
            closed = true;
            try { controller.close(); } catch {}
          }, 120);
        }
      });

      // Heartbeat keeps proxies from idling the stream out.
      const heartbeat = setInterval(() => send(": ping\n\n"), 15_000);

      const cleanup = () => {
        closed = true;
        clearInterval(heartbeat);
        unsubscribe();
        try { controller.close(); } catch {}
      };
      request.signal.addEventListener("abort", cleanup);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

export async function GET(
  request: Request,
  props: { params: Promise<{ id: string }> },
) {
  const { id } = await props.params;
  return withControlRequest((req) => handleStream(req, id), "chat")(request);
}
