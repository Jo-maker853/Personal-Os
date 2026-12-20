import "server-only";

import Database from "better-sqlite3";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { generateUUIDv7, sha256 } from "@/lib/operations/crypto-uuid";
import { dataDirectory } from "@/lib/server/settings";
// Deferred-use import: database.ts also imports this module for the shared
// schema init, but both sides only call each other inside function bodies.
import { getDatabase } from "@/lib/server/database";

/**
 * Structural SQLite handle shared by node:sqlite (the app-wide singleton in
 * lib/server/database.ts) and better-sqlite3 (standalone test connections).
 */
export interface SqliteDbLike {
  prepare(sql: string): {
    run(...params: unknown[]): unknown;
    get(...params: unknown[]): unknown;
    all(...params: unknown[]): unknown[];
  };
  exec(sql: string): unknown;
}

export type ExpenseCurrency = "PKR" | "USD";
export type ExpenseCategory = "Food" | "Transport" | "Groceries" | "Tech" | "Bills" | "Other";
export type PaymentMethod =
  | "JazzCash"
  | "EasyPaisa"
  | "SadaPay"
  | "NayaPay"
  | "Cash"
  | "Card"
  | "BankTransfer";

export interface ExpenseRecord {
  id: string;
  amount: number;
  currency: ExpenseCurrency;
  category: ExpenseCategory;
  merchant: string;
  description: string;
  payment_method: PaymentMethod;
  raw_text: string | null;
  receipt_url: string | null;
  content_hash: string;
  transaction_date: string;
  created_at: string;
}

export interface NewExpenseInput {
  id?: string;
  amount: number;
  currency: ExpenseCurrency;
  category: ExpenseCategory;
  merchant: string;
  description: string;
  payment_method: PaymentMethod;
  raw_text?: string | null;
  receipt_url?: string | null;
  content_hash: string;
  transaction_date?: string;
  created_at?: string;
}

export interface ExpenseAggregationSummary {
  todaySpend: {
    PKR: number;
    USD: number;
  };
  weeklyBreakdown: Array<{
    date: string;
    totalPKR: number;
  }>;
  categoryDistribution: Array<{
    category: ExpenseCategory;
    totalPKR: number;
    percentage: number;
  }>;
  recentTransactions: ExpenseRecord[];
  average7DayPKR: number;
  varianceVs7DayAverage: number;
  totalExpensesCount: number;
}

export const EXPENSES_TABLE_DDL = `
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,                       -- UUIDv7 (chronologically sortable)
  amount REAL NOT NULL,                      -- Normalized decimal representation
  currency TEXT NOT NULL CHECK(currency IN ('PKR', 'USD')),
  category TEXT NOT NULL CHECK(category IN ('Food', 'Transport', 'Groceries', 'Tech', 'Bills', 'Other')),
  merchant TEXT NOT NULL,                    -- Normalized merchant/payee identifier
  description TEXT NOT NULL,                 -- Short human-readable context
  payment_method TEXT NOT NULL CHECK(payment_method IN ('JazzCash', 'EasyPaisa', 'SadaPay', 'NayaPay', 'Cash', 'Card', 'BankTransfer')),
  raw_text TEXT,                             -- Original raw SMS or extracted OCR payload
  receipt_url TEXT,                          -- Local or S3/R2 storage path for image
  content_hash TEXT UNIQUE NOT NULL,         -- SHA-256 hash of raw input or image buffer (idempotency key)
  transaction_date TEXT NOT NULL,            -- ISO 8601 string of actual transaction time
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'utc'))
);

CREATE INDEX IF NOT EXISTS idx_expenses_created_at ON expenses(created_at);
CREATE INDEX IF NOT EXISTS idx_expenses_category ON expenses(category);
CREATE INDEX IF NOT EXISTS idx_expenses_payment_method ON expenses(payment_method);
CREATE INDEX IF NOT EXISTS idx_expenses_content_hash ON expenses(content_hash);
`;

/**
 * Initializes the expenses schema on any compatible SQLite database instance.
 */
export function initializeExpensesStore<T extends { exec: (sql: string) => unknown }>(db: T): T {
  db.exec(EXPENSES_TABLE_DDL);
  return db;
}

export interface ExpenseDatabaseOptions {
  dbPath?: string;
  inMemory?: boolean;
}

/**
 * Resolves the shared app-wide SQLite connection (node:sqlite singleton from
 * lib/server/database.ts). The expenses tables live in the same
 * control-center.sqlite file as every other store; opening a second
 * better-sqlite3 connection on the same file put two drivers in
 * concurrent-writer contention. Explicit inMemory/dbPath options still open
 * dedicated better-sqlite3 connections for isolated test fixtures.
 */
export function getExpenseDatabase(options: ExpenseDatabaseOptions = {}): SqliteDbLike {
  if (options.inMemory) {
    const memDb = new Database(":memory:");
    memDb.pragma("journal_mode = WAL");
    memDb.pragma("busy_timeout = 5000");
    initializeExpensesStore(memDb);
    return memDb;
  }

  if (options.dbPath) {
    const customDb = new Database(options.dbPath);
    customDb.pragma("journal_mode = WAL");
    customDb.pragma("busy_timeout = 5000");
    initializeExpensesStore(customDb);
    return customDb;
  }

  return getDatabase();
}

/**
 * Finds an expense record by its deterministic SHA-256 content hash.
 */
export function findExpenseByHash(
  contentHash: string,
  dbInstance?: SqliteDbLike,
): ExpenseRecord | null {
  const db: SqliteDbLike = dbInstance ?? getExpenseDatabase();
  const stmt = db.prepare("SELECT * FROM expenses WHERE content_hash = ? LIMIT 1");
  const row = stmt.get(contentHash) as ExpenseRecord | undefined;
  return row ?? null;
}

/**
 * Finds an expense record by its UUIDv7 ID.
 */
export function findExpenseById(
  id: string,
  dbInstance?: SqliteDbLike,
): ExpenseRecord | null {
  const db: SqliteDbLike = dbInstance ?? getExpenseDatabase();
  const stmt = db.prepare("SELECT * FROM expenses WHERE id = ? LIMIT 1");
  const row = stmt.get(id) as ExpenseRecord | undefined;
  return row ?? null;
}

/**
 * Inserts a validated expense record with strict idempotency and parameterized queries.
 */
export function insertExpense(
  input: NewExpenseInput,
  dbInstance?: SqliteDbLike,
): {
  success: boolean;
  duplicate?: boolean;
  expense?: ExpenseRecord;
  error?: string;
} {
  const db: SqliteDbLike = dbInstance ?? getExpenseDatabase();

  // Fast-path idempotency check
  const existing = findExpenseByHash(input.content_hash, db);
  if (existing) {
    return {
      success: false,
      duplicate: true,
      expense: existing,
      error: "⚠️ Notice: This receipt/SMS has already been recorded.",
    };
  }

  const id = input.id || generateUUIDv7();
  const amount = Number(input.amount);
  if (isNaN(amount) || amount <= 0) {
    return {
      success: false,
      error: "Invalid expense amount. Amount must be a positive number.",
    };
  }

  const transactionDate = input.transaction_date || new Date().toISOString();
  const rawText = input.raw_text ?? null;
  const receiptUrl = input.receipt_url ?? null;

  try {
    const stmt = input.created_at
      ? db.prepare(`
          INSERT INTO expenses (
            id, amount, currency, category, merchant, description,
            payment_method, raw_text, receipt_url, content_hash,
            transaction_date, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
      : db.prepare(`
          INSERT INTO expenses (
            id, amount, currency, category, merchant, description,
            payment_method, raw_text, receipt_url, content_hash,
            transaction_date
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

    // Single-statement insert: atomic on its own, and node:sqlite has no
    // .transaction() helper (the old better-sqlite3 wrapper bought nothing
    // here beyond the read-back below).
    const runInsert = () => {
      if (input.created_at) {
        stmt.run(
          id,
          amount,
          input.currency,
          input.category,
          input.merchant.trim(),
          input.description.trim(),
          input.payment_method,
          rawText,
          receiptUrl,
          input.content_hash,
          transactionDate,
          input.created_at,
        );
      } else {
        stmt.run(
          id,
          amount,
          input.currency,
          input.category,
          input.merchant.trim(),
          input.description.trim(),
          input.payment_method,
          rawText,
          receiptUrl,
          input.content_hash,
          transactionDate,
        );
      }
    };

    runInsert();
    const inserted = findExpenseById(id, db) as ExpenseRecord | null;
    if (!inserted) {
      return { success: false, error: "Failed to retrieve inserted expense record." };
    }

    return {
      success: true,
      duplicate: false,
      expense: inserted,
    };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    if (errorMsg.includes("UNIQUE constraint failed: expenses.content_hash")) {
      const existingRecord = findExpenseByHash(input.content_hash, db);
      return {
        success: false,
        duplicate: true,
        expense: existingRecord ?? undefined,
        error: "⚠️ Notice: This receipt/SMS has already been recorded.",
      };
    }
    return {
      success: false,
      error: `Database insertion error: ${errorMsg}`,
    };
  }
}

/**
 * Computes today's total spend (UTC calendar day) for the given currency.
 */
export function getTodaySpend(
  currency: ExpenseCurrency = "PKR",
  dbInstance?: SqliteDbLike,
): number {
  const db: SqliteDbLike = dbInstance ?? getExpenseDatabase();
  const stmt = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS today_total
    FROM expenses
    WHERE currency = ? AND date(created_at) = date('now')
  `);
  const row = stmt.get(currency) as { today_total: number } | undefined;
  return Number(row?.today_total ?? 0);
}

/**
 * Generates the daily spend breakdown for the past N days (default: 7) in PKR.
 */
export function getWeeklyBreakdown(
  days = 7,
  dbInstance?: SqliteDbLike,
): Array<{ date: string; totalPKR: number }> {
  const db: SqliteDbLike = dbInstance ?? getExpenseDatabase();

  // Pre-populate consecutive dates (YYYY-MM-DD) from (days - 1) days ago to today
  const dateMap = new Map<string, number>();
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const dateStr = d.toISOString().slice(0, 10);
    dateMap.set(dateStr, 0);
  }

  const stmt = db.prepare(`
    SELECT date(created_at) AS day, COALESCE(SUM(amount), 0) AS total
    FROM expenses
    WHERE currency = 'PKR' AND date(created_at) >= date('now', ? || ' days')
    GROUP BY date(created_at)
  `);

  const rows = stmt.all(`-${days - 1}`) as Array<{ day: string; total: number }>;
  for (const row of rows) {
    if (dateMap.has(row.day)) {
      dateMap.set(row.day, Number(row.total));
    }
  }

  return Array.from(dateMap.entries()).map(([date, totalPKR]) => ({
    date,
    totalPKR,
  }));
}

/**
 * Generates category distribution for the current month in PKR.
 * Guarantees that percentages sum mathematically to 100% when transactions exist.
 */
export function getCategoryDistribution(
  dbInstance?: SqliteDbLike,
): Array<{ category: ExpenseCategory; totalPKR: number; percentage: number }> {
  const db: SqliteDbLike = dbInstance ?? getExpenseDatabase();

  const stmt = db.prepare(`
    SELECT category, COALESCE(SUM(amount), 0) AS total
    FROM expenses
    WHERE currency = 'PKR' AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')
    GROUP BY category
    ORDER BY total DESC
  `);

  const rows = stmt.all() as Array<{ category: ExpenseCategory; total: number }>;
  const monthTotal = rows.reduce((sum, r) => sum + Number(r.total), 0);

  if (monthTotal === 0 || rows.length === 0) {
    return [];
  }

  // Calculate percentages and guarantee exact 100% mathematical sum via Largest Remainder
  const mapped = rows.map((r) => {
    const exact = (Number(r.total) / monthTotal) * 100;
    const rounded = Math.round(exact * 10) / 10;
    return {
      category: r.category,
      totalPKR: Number(r.total),
      exact,
      rounded,
      remainder: exact - Math.floor(exact * 10) / 10,
    };
  });

  const sumRounded = mapped.reduce((s, m) => s + m.rounded, 0);
  const diff = Math.round((100 - sumRounded) * 10) / 10;

  if (Math.abs(diff) > 0.001 && mapped.length > 0) {
    // Apply residual diff to the highest total category
    mapped[0].rounded = Math.round((mapped[0].rounded + diff) * 10) / 10;
  }

  return mapped.map((m) => ({
    category: m.category,
    totalPKR: m.totalPKR,
    percentage: m.rounded,
  }));
}

/**
 * Returns paginated recent expenses sorted chronologically descending.
 */
export function getRecentExpenses(
  limit = 20,
  offset = 0,
  dbInstance?: SqliteDbLike,
): ExpenseRecord[] {
  const db: SqliteDbLike = dbInstance ?? getExpenseDatabase();
  const stmt = db.prepare(`
    SELECT * FROM expenses
    ORDER BY created_at DESC, id DESC
    LIMIT ? OFFSET ?
  `);
  return stmt.all(limit, offset) as ExpenseRecord[];
}

/**
 * Returns comprehensive aggregated expense analytics for dashboard surfacing.
 */
export function getExpenseAnalytics(dbInstance?: SqliteDbLike): ExpenseAggregationSummary {
  const db: SqliteDbLike = dbInstance ?? getExpenseDatabase();

  const todayPKR = getTodaySpend("PKR", db);
  const todayUSD = getTodaySpend("USD", db);
  const weeklyBreakdown = getWeeklyBreakdown(7, db);
  const categoryDistribution = getCategoryDistribution(db);
  const recentTransactions = getRecentExpenses(20, 0, db);

  const countRow = db.prepare("SELECT COUNT(*) AS count FROM expenses").get() as { count: number };
  const totalExpensesCount = Number(countRow?.count ?? 0);

  // Calculate 7-day average and relative variance
  const past7DaysTotal = weeklyBreakdown.reduce((sum, item) => sum + item.totalPKR, 0);
  const average7DayPKR = Math.round((past7DaysTotal / 7) * 100) / 100;

  let varianceVs7DayAverage = 0;
  if (average7DayPKR > 0) {
    varianceVs7DayAverage =
      Math.round(((todayPKR - average7DayPKR) / average7DayPKR) * 1000) / 10;
  }

  return {
    todaySpend: {
      PKR: todayPKR,
      USD: todayUSD,
    },
    weeklyBreakdown,
    categoryDistribution,
    recentTransactions,
    average7DayPKR,
    varianceVs7DayAverage,
    totalExpensesCount,
  };
}
