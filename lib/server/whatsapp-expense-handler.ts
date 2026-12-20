import "server-only";

import {
  findExpenseByHash,
  getExpenseDatabase,
  getTodaySpend,
  insertExpense,
  type ExpenseRecord,
  type SqliteDbLike,
} from "@/lib/server/expense-database";
import {
  computeContentHash,
  parseExpenseFromTextOrImage,
  type ExpenseExtractionResult,
} from "@/lib/server/expense-tracker";
import { getWhatsAppAdapter } from "@/lib/gateway/adapters";

export interface ProcessWhatsAppExpenseOptions {
  senderNumber: string;
  type: "text" | "image";
  rawText?: string;
  imageBuffer?: Buffer;
  mimeType?: string;
  receiptUrl?: string;
  dbInstance?: SqliteDbLike;
  sendReply?: boolean;
}

export interface ProcessWhatsAppExpenseResult {
  status: "recorded" | "duplicate" | "income_skipped" | "invalid_amount" | "error";
  replyMessage: string;
  contentHash: string;
  expense?: ExpenseRecord;
  todayTotal?: number;
  extraction?: ExpenseExtractionResult;
  error?: string;
}

/**
 * Heuristic to detect if inbound WhatsApp text is financial telemetry (SMS/receipt/bill).
 */
export function isFinancialTelemetryText(text: string): boolean {
  if (!text || typeof text !== "string") return false;
  const t = text.toLowerCase();

  const financialTokens = [
    "rs.",
    "rs ",
    "pkr",
    "debited",
    "credited",
    "spent",
    "paid",
    "transferred",
    "charge",
    "receipt",
    "tid:",
    "easypaisa",
    "jazzcash",
    "sadapay",
    "nayapay",
    "muntaqil",
    "mosool",
    "wasool",
    "balance",
    "bill payment",
    "k-electric",
    "daraz",
  ];

  return financialTokens.some((token) => t.includes(token));
}

/**
 * Autonomous WhatsApp Receipt Ingestion & Idempotency Pipeline:
 * 1. Computes SHA-256 content_hash over raw text or image bytes.
 * 2. Checks SQLite for existing content_hash. Returns duplicate warning if found.
 * 3. Calls parseExpenseFromTextOrImage().
 * 4. Checks directionality. If isExpense === false, skips logging.
 * 5. In an atomic transaction, persists the expense and computes today's total PKR spend.
 * 6. Dispatches WhatsApp outbound reply:
 *    "Recorded: Rs. {amount} at {merchant} ({category}) via {paymentMethod}. Today's total: Rs. {today_total}."
 */
export async function processWhatsAppExpensePayload(
  options: ProcessWhatsAppExpenseOptions,
): Promise<ProcessWhatsAppExpenseResult> {
  const db = options.dbInstance ?? getExpenseDatabase();
  const inputBufferOrString =
    options.type === "image" && options.imageBuffer
      ? options.imageBuffer
      : (options.rawText || "").trim();

  if (!inputBufferOrString || (typeof inputBufferOrString === "string" && !inputBufferOrString)) {
    return {
      status: "error",
      replyMessage: "⚠️ Empty input received. Please provide receipt text or an image.",
      contentHash: "",
      error: "Empty message payload",
    };
  }

  // 1. Compute SHA-256 content_hash
  const contentHash = computeContentHash(inputBufferOrString);

  // 2. Query SQLite for existing content_hash
  const existing = findExpenseByHash(contentHash, db);
  if (existing) {
    const duplicateReply = "⚠️ Notice: This receipt/SMS has already been recorded.";
    if (options.sendReply && options.senderNumber) {
      await dispatchReply(options.senderNumber, duplicateReply);
    }
    return {
      status: "duplicate",
      replyMessage: duplicateReply,
      contentHash,
      expense: existing,
    };
  }

  // 3. Multimodal / Deterministic extraction
  const extraction = await parseExpenseFromTextOrImage(inputBufferOrString, {
    mimeType: options.mimeType,
    caption: options.rawText,
  });

  // 4. Direction Filter: If isExpense === false, drop without writing to SQLite
  if (!extraction.isExpense) {
    const incomeReply = "ℹ️ Transaction recognized as income/inbound credit. Skipped expense logging.";
    if (options.sendReply && options.senderNumber) {
      await dispatchReply(options.senderNumber, incomeReply);
    }
    return {
      status: "income_skipped",
      replyMessage: incomeReply,
      contentHash,
      extraction,
    };
  }

  // Ensure positive amount
  if (extraction.amount <= 0) {
    const invalidReply = "⚠️ Transaction rejected: Expense amount must be greater than zero.";
    if (options.sendReply && options.senderNumber) {
      await dispatchReply(options.senderNumber, invalidReply);
    }
    return {
      status: "invalid_amount",
      replyMessage: invalidReply,
      contentHash,
      extraction,
    };
  }

  // 5. Atomic Transaction: Persist record and compute today's total spend
  const insertResult = insertExpense(
    {
      amount: extraction.amount,
      currency: extraction.currency,
      category: extraction.category,
      merchant: extraction.merchant,
      description: extraction.description,
      payment_method: extraction.paymentMethod,
      raw_text: options.type === "text" ? options.rawText ?? null : null,
      receipt_url: options.receiptUrl ?? null,
      content_hash: contentHash,
      transaction_date: new Date().toISOString(),
    },
    db,
  );

  if (!insertResult.success || !insertResult.expense) {
    if (insertResult.duplicate) {
      const duplicateReply = "⚠️ Notice: This receipt/SMS has already been recorded.";
      return {
        status: "duplicate",
        replyMessage: duplicateReply,
        contentHash,
        expense: insertResult.expense,
      };
    }
    return {
      status: "error",
      replyMessage: `❌ Failed to save expense: ${insertResult.error || "Unknown error"}`,
      contentHash,
      error: insertResult.error,
    };
  }

  // Query today's total PKR spend
  const todayTotal = getTodaySpend("PKR", db);

  // 6. Dispatch WhatsApp outbound reply
  const amountFormatted = extraction.amount.toLocaleString("en-US", {
    maximumFractionDigits: 2,
  });
  const todayFormatted = todayTotal.toLocaleString("en-US", {
    maximumFractionDigits: 2,
  });

  const replyMessage = `Recorded: Rs. ${amountFormatted} at ${extraction.merchant} (${extraction.category}) via ${extraction.paymentMethod}. Today's total: Rs. ${todayFormatted}.`;

  if (options.sendReply && options.senderNumber) {
    await dispatchReply(options.senderNumber, replyMessage);
  }

  return {
    status: "recorded",
    replyMessage,
    contentHash,
    expense: insertResult.expense,
    todayTotal,
    extraction,
  };
}

/**
 * Dispatches an outbound WhatsApp text message via Meta adapter.
 */
async function dispatchReply(recipientNumber: string, text: string): Promise<void> {
  try {
    const adapter = getWhatsAppAdapter("meta");
    await adapter.sendMessage({
      to: recipientNumber,
      text,
    });
  } catch (err) {
    console.warn("[WhatsApp Expense Handler] Failed to dispatch outbound reply:", err);
  }
}
