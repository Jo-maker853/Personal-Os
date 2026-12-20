import { NextRequest, NextResponse } from "next/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { dataDirectory } from "@/lib/server/settings";
import {
  findExpenseByHash,
  getExpenseAnalytics,
  getExpenseDatabase,
  getTodaySpend,
  insertExpense,
  type ExpenseCategory,
  type ExpenseCurrency,
  type PaymentMethod,
} from "@/lib/server/expense-database";
import {
  computeContentHash,
  parseExpenseFromTextOrImage,
} from "@/lib/server/expense-tracker";
import { sameOriginMutationGuard } from "@/lib/security/request";

export const dynamic = "force-dynamic";

const DirectExpenseInputSchema = z.object({
  amount: z.number().positive("Amount must be a positive number"),
  currency: z.enum(["PKR", "USD"]).default("PKR"),
  category: z.enum(["Food", "Transport", "Groceries", "Tech", "Bills", "Other"]),
  merchant: z.string().min(1, "Merchant cannot be empty"),
  description: z.string().default("Manual transaction entry"),
  payment_method: z.enum([
    "JazzCash",
    "EasyPaisa",
    "SadaPay",
    "NayaPay",
    "Cash",
    "Card",
    "BankTransfer",
  ]),
  raw_text: z.string().nullable().optional(),
  receipt_url: z.string().nullable().optional(),
  content_hash: z.string().optional(),
  transaction_date: z.string().optional(),
});

/**
 * GET /api/expenses:
 * Returns aggregate financial intelligence payload:
 * - todaySpend: Total PKR and USD spent today (since 00:00:00 UTC)
 * - weeklyBreakdown: Array of daily totals for past 7 days ({ date, totalPKR })
 * - categoryDistribution: Aggregated categories for current month ({ category, totalPKR, percentage })
 * - recentTransactions: Paginated latest 20 expense records
 */
export async function GET(req: NextRequest) {
  try {
    const db = getExpenseDatabase();
    const analytics = getExpenseAnalytics(db);

    return NextResponse.json(analytics, {
      status: 200,
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch (error: unknown) {
    console.error("[GET /api/expenses] Error generating expense analytics:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 },
    );
  }
}

/**
 * POST /api/expenses:
 * Ingests financial transaction either via:
 * 1. Unstructured raw text (SMS / forwarded alert)
 * 2. Multipart form data with visual receipt image (JPEG, PNG, WebP)
 * 3. Structured manual JSON entry
 */
export async function POST(req: NextRequest) {
  const originRejection = sameOriginMutationGuard(req);
  if (originRejection) return originRejection;
  try {
    const db = getExpenseDatabase();
    const contentType = req.headers.get("content-type") || "";

    // A. Handle Multipart Form Data (Receipt Image Upload)
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = (formData.get("receipt") ||
        formData.get("file") ||
        formData.get("image")) as File | null;
      const caption = String(formData.get("caption") || formData.get("raw_text") || "").trim();

      if (!file && !caption) {
        return NextResponse.json(
          { error: "No receipt image or text payload provided in form data." },
          { status: 400 },
        );
      }

      let contentHash = "";
      let receiptUrl: string | null = null;
      let fileBuffer: Buffer | undefined;

      if (file && typeof file.arrayBuffer === "function") {
        const arrayBuf = await file.arrayBuffer();
        fileBuffer = Buffer.from(arrayBuf);
        contentHash = computeContentHash(fileBuffer);

        // Check idempotency before expensive AI processing
        const existing = findExpenseByHash(contentHash, db);
        if (existing) {
          return NextResponse.json(
            {
              error: "⚠️ Notice: This receipt/SMS has already been recorded.",
              duplicate: true,
              expense: existing,
            },
            { status: 409 },
          );
        }

        // Persist file locally in receipts storage
        const receiptsDir = path.join(dataDirectory(), "receipts");
        mkdirSync(receiptsDir, { recursive: true, mode: 0o700 });
        const ext = file.type.includes("png")
          ? "png"
          : file.type.includes("webp")
            ? "webp"
            : "jpg";
        const filename = `${contentHash}.${ext}`;
        const filePath = path.join(receiptsDir, filename);
        writeFileSync(filePath, fileBuffer);
        receiptUrl = `/api/expenses/receipts/${filename}`;
      } else {
        contentHash = computeContentHash(caption);
        const existing = findExpenseByHash(contentHash, db);
        if (existing) {
          return NextResponse.json(
            {
              error: "⚠️ Notice: This receipt/SMS has already been recorded.",
              duplicate: true,
              expense: existing,
            },
            { status: 409 },
          );
        }
      }

      // Execute Multimodal Extraction
      const extraction = await parseExpenseFromTextOrImage(fileBuffer || caption, {
        mimeType: file?.type || "image/jpeg",
        caption,
      });

      // Strict Directionality Filter: Rejects inbound credits
      if (!extraction.isExpense) {
        return NextResponse.json(
          {
            error: "ℹ️ Transaction recognized as income/inbound credit. Skipped expense logging.",
            isExpense: false,
            extraction,
          },
          { status: 422 },
        );
      }

      if (extraction.amount <= 0) {
        return NextResponse.json(
          {
            error: "Failed to extract valid non-zero expense amount from receipt image.",
            extraction,
          },
          { status: 400 },
        );
      }

      // Idempotent database insertion
      const insertResult = insertExpense(
        {
          amount: extraction.amount,
          currency: extraction.currency,
          category: extraction.category,
          merchant: extraction.merchant,
          description: extraction.description,
          payment_method: extraction.paymentMethod,
          raw_text: caption || `Receipt image (${file?.name || "upload"})`,
          receipt_url: receiptUrl,
          content_hash: contentHash,
          transaction_date: new Date().toISOString(),
        },
        db,
      );

      if (!insertResult.success || !insertResult.expense) {
        return NextResponse.json(
          {
            error: insertResult.error || "Failed to persist expense record.",
            duplicate: insertResult.duplicate,
          },
          { status: insertResult.duplicate ? 409 : 500 },
        );
      }

      const todayPKR = getTodaySpend("PKR", db);

      return NextResponse.json(
        {
          success: true,
          message: `Recorded: Rs. ${extraction.amount} at ${extraction.merchant} (${extraction.category}) via ${extraction.paymentMethod}.`,
          expense: insertResult.expense,
          todayTotalPKR: todayPKR,
        },
        { status: 201 },
      );
    }

    // B. Handle JSON Payload
    const rawBody = await req.json();

    // Case B1: Raw text / SMS ingestion via JSON
    if (typeof rawBody.raw_text === "string" && rawBody.raw_text.trim()) {
      const text = rawBody.raw_text.trim();
      const contentHash = computeContentHash(text);

      const existing = findExpenseByHash(contentHash, db);
      if (existing) {
        return NextResponse.json(
          {
            error: "⚠️ Notice: This receipt/SMS has already been recorded.",
            duplicate: true,
            expense: existing,
          },
          { status: 409 },
        );
      }

      const extraction = await parseExpenseFromTextOrImage(text);

      if (!extraction.isExpense) {
        return NextResponse.json(
          {
            error: "ℹ️ Transaction recognized as income/inbound credit. Skipped expense logging.",
            isExpense: false,
            extraction,
          },
          { status: 422 },
        );
      }

      if (extraction.amount <= 0) {
        return NextResponse.json(
          {
            error: "Could not parse a positive expense amount from provided text.",
            extraction,
          },
          { status: 400 },
        );
      }

      const insertResult = insertExpense(
        {
          amount: extraction.amount,
          currency: extraction.currency,
          category: extraction.category,
          merchant: extraction.merchant,
          description: extraction.description,
          payment_method: extraction.paymentMethod,
          raw_text: text,
          receipt_url: rawBody.receipt_url || null,
          content_hash: contentHash,
          transaction_date: rawBody.transaction_date || new Date().toISOString(),
        },
        db,
      );

      if (!insertResult.success || !insertResult.expense) {
        return NextResponse.json(
          {
            error: insertResult.error || "Failed to persist expense record.",
            duplicate: insertResult.duplicate,
          },
          { status: insertResult.duplicate ? 409 : 500 },
        );
      }

      const todayPKR = getTodaySpend("PKR", db);

      return NextResponse.json(
        {
          success: true,
          message: `Recorded: Rs. ${extraction.amount} at ${extraction.merchant} (${extraction.category}) via ${extraction.paymentMethod}.`,
          expense: insertResult.expense,
          todayTotalPKR: todayPKR,
        },
        { status: 201 },
      );
    }

    // Case B2: Structured Direct Expense Entry
    const parsedInput = DirectExpenseInputSchema.safeParse({
      amount: Number(rawBody.amount),
      currency: rawBody.currency || "PKR",
      category: rawBody.category,
      merchant: rawBody.merchant,
      description: rawBody.description || `Expense at ${rawBody.merchant}`,
      payment_method: rawBody.payment_method || rawBody.paymentMethod || "Card",
      raw_text: rawBody.raw_text || null,
      receipt_url: rawBody.receipt_url || null,
      content_hash:
        rawBody.content_hash ||
        computeContentHash(
          JSON.stringify({
            amount: rawBody.amount,
            merchant: rawBody.merchant,
            category: rawBody.category,
            time: rawBody.transaction_date || Date.now(),
          }),
        ),
      transaction_date: rawBody.transaction_date || new Date().toISOString(),
    });

    if (!parsedInput.success) {
      return NextResponse.json(
        {
          error: "Invalid expense data",
          issues: parsedInput.error.format(),
        },
        { status: 400 },
      );
    }

    const validData = parsedInput.data;
    const contentHash = validData.content_hash || computeContentHash(JSON.stringify(validData));

    const insertResult = insertExpense(
      {
        amount: validData.amount,
        currency: validData.currency as ExpenseCurrency,
        category: validData.category as ExpenseCategory,
        merchant: validData.merchant,
        description: validData.description,
        payment_method: validData.payment_method as PaymentMethod,
        raw_text: validData.raw_text ?? null,
        receipt_url: validData.receipt_url ?? null,
        content_hash: contentHash,
        transaction_date: validData.transaction_date || new Date().toISOString(),
      },
      db,
    );

    if (!insertResult.success || !insertResult.expense) {
      return NextResponse.json(
        {
          error: insertResult.error || "Failed to persist expense record.",
          duplicate: insertResult.duplicate,
        },
        { status: insertResult.duplicate ? 409 : 500 },
      );
    }

    const todayPKR = getTodaySpend("PKR", db);

    return NextResponse.json(
      {
        success: true,
        message: `Recorded: Rs. ${validData.amount} at ${validData.merchant} (${validData.category}) via ${validData.payment_method}.`,
        expense: insertResult.expense,
        todayTotalPKR: todayPKR,
      },
      { status: 201 },
    );
  } catch (error: unknown) {
    console.error("[POST /api/expenses] Ingestion error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to process expense" },
      { status: 500 },
    );
  }
}
