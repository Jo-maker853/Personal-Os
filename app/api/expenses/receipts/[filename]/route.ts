import { NextRequest, NextResponse } from "next/server";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { dataDirectory } from "@/lib/server/settings";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ filename: string }> }
) {
  const { filename } = await context.params;

  // Strict LFI / Path Traversal Guard: Allow only SHA-256 hex followed by extension
  if (!/^[a-f0-9]{64}\.(jpg|jpeg|png|webp)$/i.test(filename)) {
    return NextResponse.json({ error: "Invalid receipt identifier" }, { status: 400 });
  }

  const receiptsDir = path.join(dataDirectory(), "receipts");
  const filePath = path.join(receiptsDir, filename);

  if (!existsSync(filePath)) {
    return NextResponse.json({ error: "Receipt image not found" }, { status: 404 });
  }

  const fileBuffer = readFileSync(filePath);
  const ext = path.extname(filename).toLowerCase();
  const contentType =
    ext === ".png"
      ? "image/png"
      : ext === ".webp"
      ? "image/webp"
      : "image/jpeg";

  return new Response(fileBuffer, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
}
