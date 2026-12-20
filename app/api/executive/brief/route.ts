import { NextResponse } from "next/server";
import {
  executeExecutiveBriefing,
  isBriefExecutedForDate,
  formatDateForTimeZone,
  initializeExecutiveBriefStore,
} from "@/src/server/proactive-executive";
import { getDatabase } from "@/lib/server/database";
import { sameOriginMutationGuard } from "@/lib/security/request";
import { isSystemLockedDown } from "@/lib/security/lockdown-state";

export async function POST(req: Request) {
  const originRejection = sameOriginMutationGuard(req);
  if (originRejection) return originRejection;
  if (isSystemLockedDown()) {
    return NextResponse.json(
      {
        success: false,
        error: "Emergency lockdown is engaged; executive briefings are suspended until an admin reset.",
      },
      { status: 423 },
    );
  }
  try {
    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      // Empty or invalid body is accepted as default params
    }

    const bypassLock = Boolean(body.bypassLock);
    const targetLocation =
      typeof body.targetLocation === "string" ? body.targetLocation : undefined;
    const voiceOverride =
      typeof body.voiceOverride === "string" ? body.voiceOverride : undefined;
    const timeZone =
      typeof body.timeZone === "string" ? body.timeZone : "Asia/Karachi";

    const result = await executeExecutiveBriefing({
      bypassLock,
      targetLocation,
      voiceOverride,
      timeZone,
    });

    const audioUrl = result.audioPath
      ? `/api/executive/brief?date=${encodeURIComponent(result.briefDate)}&format=audio`
      : "";

    return NextResponse.json(
      {
        success: result.success,
        briefDate: result.briefDate,
        script: result.script,
        audioUrl,
        audioPath: result.audioPath,
        audioSizeBytes: result.audioSizeBytes,
        wordCount: result.wordCount,
        executionDurationMs: result.executionDurationMs,
        whatsappStatus: result.whatsappStatus,
        context: result.context,
      },
      { status: 200 },
    );
  } catch (err: unknown) {
    const errorObj = err as Error & { statusCode?: number };
    const statusCode = errorObj.statusCode || 500;
    const message = errorObj.message || "Executive briefing execution failed";

    if (statusCode === 409 || message.includes("already in progress")) {
      return NextResponse.json(
        {
          success: false,
          error: message,
          code: "CONCURRENCY_CONFLICT",
        },
        { status: 409 },
      );
    }

    return NextResponse.json(
      {
        success: false,
        error: message,
      },
      { status: statusCode },
    );
  }
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const timeZone = searchParams.get("timeZone") || "Asia/Karachi";
    const dateQuery =
      searchParams.get("date") || formatDateForTimeZone(new Date(), timeZone);

    const db = getDatabase();
    initializeExecutiveBriefStore(db);

    const row = db
      .prepare(
        `SELECT * FROM executive_brief_logs WHERE brief_date = ? LIMIT 1`,
      )
      .get(dateQuery) as Record<string, unknown> | undefined;

    if (!row) {
      return NextResponse.json(
        {
          executed: false,
          briefDate: dateQuery,
          status: "NOT_RUN",
        },
        { status: 200 },
      );
    }

    return NextResponse.json(
      {
        executed: true,
        briefDate: row.brief_date,
        status: row.status,
        script: row.script_text,
        audioPath: row.audio_path,
        whatsappStatus: row.whatsapp_status,
        durationMs: row.duration_ms,
        wordCount: row.word_count,
        triggeredAt: row.triggered_at,
        error: row.error_message,
      },
      { status: 200 },
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: (err as Error).message,
      },
      { status: 500 },
    );
  }
}
