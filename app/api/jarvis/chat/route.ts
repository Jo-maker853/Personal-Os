import { withControlRequest } from "@/lib/security/control-session";
import type { JarvisChatRequest, JarvisEvent } from "@/lib/jarvis-types";
import { runAgentTurn } from "@/lib/server/jarvis-agent";

export const runtime = "nodejs";

async function handlePost(request: Request) {
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json({ error: "Content-Type must be application/json." }, { status: 415 });
  }

  const raw = await request.text();
  if (raw.length > 32_768) {
    return Response.json({ error: "Request payload too large." }, { status: 413 });
  }

  let body: JarvisChatRequest;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Malformed JSON payload." }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: JarvisEvent) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      // The client aborts generation via fetch cancel; surface that to the
      // agent loop so chained steps stop scheduling new work.
      const signal = request.signal;
      try {
        await runAgentTurn({ body, emit, signal });
      } catch (error) {
        emit({
          type: "error",
          code: "PROCESSING_ERROR",
          message: error instanceof Error ? error.message : "J.A.R.V.I.S. encountered an unexpected error.",
          retryable: true,
        });
        emit({ type: "done", conversationId: body.conversationId || `conv_${Date.now()}` });
      } finally {
        controller.close();
      }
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

export const POST = withControlRequest(handlePost, "chat");
