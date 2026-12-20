"use client";

import React, { useEffect, useState, useTransition } from "react";
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Copy,
  CreditCard,
  DollarSign,
  FileText,
  ImageIcon,
  Layers,
  Loader2,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import type {
  ExpenseAggregationSummary,
  ExpenseCategory,
  ExpenseRecord,
  PaymentMethod,
} from "@/lib/server/expense-database";

export interface ExpenseAnalyticsCardProps {
  initialData?: ExpenseAggregationSummary | null;
  onRefreshRequested?: () => void;
  className?: string;
}

const CATEGORY_COLORS: Record<
  ExpenseCategory,
  { bg: string; text: string; bar: string; border: string }
> = {
  Food: {
    bg: "bg-amber-500/10 dark:bg-amber-500/20",
    text: "text-amber-600 dark:text-amber-400",
    bar: "bg-amber-500",
    border: "border-amber-500/30",
  },
  Transport: {
    bg: "bg-sky-500/10 dark:bg-sky-500/20",
    text: "text-sky-600 dark:text-sky-400",
    bar: "bg-sky-500",
    border: "border-sky-500/30",
  },
  Groceries: {
    bg: "bg-emerald-500/10 dark:bg-emerald-500/20",
    text: "text-emerald-600 dark:text-emerald-400",
    bar: "bg-emerald-500",
    border: "border-emerald-500/30",
  },
  Tech: {
    bg: "bg-violet-500/10 dark:bg-violet-500/20",
    text: "text-violet-600 dark:text-violet-400",
    bar: "bg-violet-500",
    border: "border-violet-500/30",
  },
  Bills: {
    bg: "bg-rose-500/10 dark:bg-rose-500/20",
    text: "text-rose-600 dark:text-rose-400",
    bar: "bg-rose-500",
    border: "border-rose-500/30",
  },
  Other: {
    bg: "bg-slate-500/10 dark:bg-slate-500/20",
    text: "text-slate-600 dark:text-slate-400",
    bar: "bg-slate-500",
    border: "border-slate-500/30",
  },
};

const PAYMENT_METHOD_BADGES: Record<PaymentMethod, { label: string; badgeClass: string }> = {
  SadaPay: {
    label: "SadaPay",
    badgeClass: "bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30",
  },
  EasyPaisa: {
    label: "EasyPaisa",
    badgeClass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  },
  JazzCash: {
    label: "JazzCash",
    badgeClass: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  },
  NayaPay: {
    label: "NayaPay",
    badgeClass: "bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30",
  },
  BankTransfer: {
    label: "Raast / IBFT",
    badgeClass: "bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30",
  },
  Card: {
    label: "Card / POS",
    badgeClass: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
  },
  Cash: {
    label: "Cash",
    badgeClass: "bg-zinc-500/15 text-zinc-700 dark:text-zinc-300 border-zinc-500/30",
  },
};

export function ExpenseAnalyticsCard({
  initialData = null,
  onRefreshRequested,
  className = "",
}: ExpenseAnalyticsCardProps) {
  const [data, setData] = useState<ExpenseAggregationSummary | null>(initialData);
  const [loading, setLoading] = useState(!initialData);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // Quick Add Modal State
  const [showAddModal, setShowAddModal] = useState(false);
  const [addMode, setAddMode] = useState<"sms" | "image" | "manual">("sms");
  const [rawText, setRawText] = useState("");
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const [manualForm, setManualForm] = useState({
    amount: "",
    currency: "PKR" as "PKR" | "USD",
    category: "Food" as ExpenseCategory,
    merchant: "",
    payment_method: "SadaPay" as PaymentMethod,
    description: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [formFeedback, setFormFeedback] = useState<{
    type: "success" | "error" | "warning";
    message: string;
  } | null>(null);

  // Audit Viewer Modal State
  const [inspectedExpense, setInspectedExpense] = useState<ExpenseRecord | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  // Search in recent transactions
  const [searchQuery, setSearchQuery] = useState("");

  const fetchAnalytics = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetch("/api/expenses", { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: Failed to load expense telemetry`);
      }
      const json: ExpenseAggregationSummary = await res.json();
      setData(json);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load expenses");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!initialData) {
      fetchAnalytics();
    }
  }, [initialData]);

  const handleQuickAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFormFeedback(null);

    try {
      if (addMode === "sms") {
        if (!rawText.trim()) {
          setFormFeedback({ type: "error", message: "Please enter SMS or transaction text." });
          setSubmitting(false);
          return;
        }

        const res = await fetch("/api/expenses", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ raw_text: rawText.trim() }),
        });

        const json = await res.json();
        if (!res.ok) {
          if (res.status === 409) {
            setFormFeedback({
              type: "warning",
              message: json.error || "⚠️ Notice: This receipt/SMS has already been recorded.",
            });
          } else if (res.status === 422) {
            setFormFeedback({
              type: "warning",
              message: json.error || "ℹ️ Recognized as income/inbound credit. Skipped logging.",
            });
          } else {
            setFormFeedback({ type: "error", message: json.error || "Failed to record expense." });
          }
          setSubmitting(false);
          return;
        }

        setFormFeedback({
          type: "success",
          message: json.message || "Expense successfully parsed and recorded!",
        });
        setRawText("");
        await fetchAnalytics();
        if (onRefreshRequested) onRefreshRequested();
        setTimeout(() => setShowAddModal(false), 1500);
      } else if (addMode === "image") {
        if (!receiptFile && !rawText.trim()) {
          setFormFeedback({
            type: "error",
            message: "Please choose a receipt image file to upload.",
          });
          setSubmitting(false);
          return;
        }

        const formData = new FormData();
        if (receiptFile) formData.append("receipt", receiptFile);
        if (rawText.trim()) formData.append("caption", rawText.trim());

        const res = await fetch("/api/expenses", {
          method: "POST",
          body: formData,
        });

        const json = await res.json();
        if (!res.ok) {
          if (res.status === 409) {
            setFormFeedback({
              type: "warning",
              message: json.error || "⚠️ Duplicate receipt image already recorded.",
            });
          } else if (res.status === 422) {
            setFormFeedback({
              type: "warning",
              message: json.error || "ℹ️ Inbound credit detected. Skipped expense logging.",
            });
          } else {
            setFormFeedback({ type: "error", message: json.error || "Failed to parse receipt image." });
          }
          setSubmitting(false);
          return;
        }

        setFormFeedback({
          type: "success",
          message: json.message || "Visual receipt analyzed and logged successfully!",
        });
        setReceiptFile(null);
        setFilePreview(null);
        setRawText("");
        await fetchAnalytics();
        if (onRefreshRequested) onRefreshRequested();
        setTimeout(() => setShowAddModal(false), 1500);
      } else if (addMode === "manual") {
        const amt = parseFloat(manualForm.amount);
        if (isNaN(amt) || amt <= 0) {
          setFormFeedback({ type: "error", message: "Please enter a valid positive amount." });
          setSubmitting(false);
          return;
        }
        if (!manualForm.merchant.trim()) {
          setFormFeedback({ type: "error", message: "Merchant name is required." });
          setSubmitting(false);
          return;
        }

        const res = await fetch("/api/expenses", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: amt,
            currency: manualForm.currency,
            category: manualForm.category,
            merchant: manualForm.merchant.trim(),
            payment_method: manualForm.payment_method,
            description: manualForm.description.trim() || `Manual entry at ${manualForm.merchant}`,
          }),
        });

        const json = await res.json();
        if (!res.ok) {
          setFormFeedback({ type: "error", message: json.error || "Failed to record expense." });
          setSubmitting(false);
          return;
        }

        setFormFeedback({
          type: "success",
          message: json.message || "Manual expense logged successfully!",
        });
        setManualForm({
          amount: "",
          currency: "PKR",
          category: "Food",
          merchant: "",
          payment_method: "SadaPay",
          description: "",
        });
        await fetchAnalytics();
        if (onRefreshRequested) onRefreshRequested();
        setTimeout(() => setShowAddModal(false), 1500);
      }
    } catch (err: unknown) {
      setFormFeedback({
        type: "error",
        message: err instanceof Error ? err.message : "Network error occurred",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setReceiptFile(file);
      const reader = new FileReader();
      reader.onload = () => setFilePreview(reader.result as string);
      reader.readAsDataURL(file);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
  };

  // Filter recent transactions
  const filteredTransactions = (data?.recentTransactions || []).filter((tx) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      tx.merchant.toLowerCase().includes(q) ||
      tx.category.toLowerCase().includes(q) ||
      tx.payment_method.toLowerCase().includes(q) ||
      tx.description.toLowerCase().includes(q) ||
      String(tx.amount).includes(q)
    );
  });

  // Calculate maximum weekly day spend for bar scaling
  const maxWeeklySpend = Math.max(
    ...(data?.weeklyBreakdown?.map((d) => d.totalPKR) || [1]),
    1,
  );

  return (
    <div
      className={`relative flex flex-col gap-6 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-5 md:p-7 shadow-sm ${className}`}
    >
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 dark:border-zinc-800/80 pb-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white shadow-md shadow-emerald-500/20">
            <Receipt className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-zinc-50">
                Financial Receipt & Expense Intelligence
              </h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                <ShieldCheck className="h-3 w-3" /> Zero-Leakage
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Pakistani FinTech telemetry, multimodal WhatsApp receipt ingestion & real-time ledger
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              startTransition(() => {
                fetchAnalytics();
                if (onRefreshRequested) onRefreshRequested();
              });
            }}
            disabled={loading || isPending}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors"
            title="Refresh analytics telemetry"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || isPending ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            onClick={() => {
              setFormFeedback(null);
              setShowAddModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 text-xs font-semibold shadow-sm transition-colors"
          >
            <Plus className="h-4 w-4" /> Quick Add / Scan
          </button>
        </div>
      </div>

      {/* Loading & Error States */}
      {loading && !data && (
        <div className="flex h-48 flex-col items-center justify-center gap-3 text-slate-400 dark:text-zinc-500">
          <Loader2 className="h-7 w-7 animate-spin text-emerald-500" />
          <span className="text-sm font-medium">Aggregating real-time ledger telemetry...</span>
        </div>
      )}

      {error && !data && (
        <div className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-600 dark:text-rose-400 flex items-center gap-3">
          <AlertCircle className="h-5 w-5 flex-shrink-0" />
          <span>Failed to load financial records: {error}</span>
        </div>
      )}

      {data && (
        <>
          {/* Top Metric Cards Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Card 1: Today's Spend PKR */}
            <div className="rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/50 dark:bg-zinc-900/50 p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                  Today's Spend (PKR)
                </span>
                <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <Wallet className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-extrabold text-slate-900 dark:text-zinc-50">
                  Rs. {data.todaySpend.PKR.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-xs">
                  {data.varianceVs7DayAverage >= 0 ? (
                    <span className="inline-flex items-center text-amber-600 dark:text-amber-400 font-semibold">
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      +{data.varianceVs7DayAverage}%
                    </span>
                  ) : (
                    <span className="inline-flex items-center text-emerald-600 dark:text-emerald-400 font-semibold">
                      <ArrowDownRight className="h-3.5 w-3.5" />
                      {data.varianceVs7DayAverage}%
                    </span>
                  )}
                  <span className="text-slate-400 dark:text-zinc-500">vs 7-day daily avg</span>
                </div>
              </div>
            </div>

            {/* Card 2: Today's Spend USD */}
            <div className="rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/50 dark:bg-zinc-900/50 p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                  Today's Spend (USD)
                </span>
                <div className="p-1.5 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <DollarSign className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-extrabold text-slate-900 dark:text-zinc-50">
                  ${data.todaySpend.USD.toLocaleString("en-US", { minimumFractionDigits: 2 })}
                </div>
                <div className="mt-1 text-xs text-slate-400 dark:text-zinc-500">
                  Cross-border & Cloud SaaS
                </div>
              </div>
            </div>

            {/* Card 3: 7-Day Daily Velocity Average */}
            <div className="rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/50 dark:bg-zinc-900/50 p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                  7-Day Daily Velocity
                </span>
                <div className="p-1.5 rounded-lg bg-purple-500/10 text-purple-600 dark:text-purple-400">
                  <TrendingUp className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-extrabold text-slate-900 dark:text-zinc-50">
                  Rs. {data.average7DayPKR.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                </div>
                <div className="mt-1 text-xs text-slate-400 dark:text-zinc-500">
                  Average expenditure per day
                </div>
              </div>
            </div>

            {/* Card 4: Ledger Depth & Invariant Health */}
            <div className="rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/50 dark:bg-zinc-900/50 p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                  Immutable Records
                </span>
                <div className="p-1.5 rounded-lg bg-teal-500/10 text-teal-600 dark:text-teal-400">
                  <Layers className="h-4 w-4" />
                </div>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-extrabold text-slate-900 dark:text-zinc-50">
                  {data.totalExpensesCount}
                </div>
                <div className="mt-1 flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" /> 100% SHA-256 Deduplicated
                </div>
              </div>
            </div>
          </div>

          {/* Charts Row: Weekly Velocity & Category Distribution */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Weekly Spend Velocity Chart (2 cols) */}
            <div className="lg:col-span-2 rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/30 dark:bg-zinc-900/30 p-5">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-emerald-500" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                    Weekly Outflow Velocity (Last 7 Days)
                  </h3>
                </div>
                <span className="text-xs text-slate-500 dark:text-zinc-400 font-medium">PKR</span>
              </div>

              {/* Bar Visualizer */}
              <div className="mt-6 flex h-44 items-end justify-between gap-2 pt-6 px-2">
                {data.weeklyBreakdown.map((day, idx) => {
                  const heightPercent =
                    maxWeeklySpend > 0
                      ? Math.max(Math.round((day.totalPKR / maxWeeklySpend) * 100), 6)
                      : 6;
                  const isToday = idx === data.weeklyBreakdown.length - 1;
                  const dateFormatted = day.date.slice(5); // MM-DD

                  return (
                    <div
                      key={day.date}
                      className="group relative flex flex-1 flex-col items-center h-full justify-end"
                    >
                      {/* Floating tooltip */}
                      <div className="absolute -top-9 hidden group-hover:flex z-10 flex-col items-center rounded-md bg-slate-900 dark:bg-zinc-800 px-2 py-1 text-[11px] font-semibold text-white shadow-md pointer-events-none whitespace-nowrap">
                        <span>{day.date}</span>
                        <span className="text-emerald-400">Rs. {day.totalPKR.toLocaleString()}</span>
                      </div>

                      {/* Spend text on top of bar if non-zero */}
                      {day.totalPKR > 0 && (
                        <span className="mb-1 text-[10px] font-medium text-slate-500 dark:text-zinc-400">
                          {day.totalPKR >= 1000
                            ? `${(day.totalPKR / 1000).toFixed(1)}k`
                            : day.totalPKR}
                        </span>
                      )}

                      {/* Bar */}
                      <div
                        style={{ height: `${heightPercent}%` }}
                        className={`w-full max-w-[48px] rounded-t-lg transition-all duration-300 ${
                          isToday
                            ? "bg-gradient-to-t from-emerald-600 to-teal-400 shadow-sm shadow-emerald-500/30 ring-2 ring-emerald-500/40"
                            : "bg-slate-300 dark:bg-zinc-700 hover:bg-slate-400 dark:hover:bg-zinc-600"
                        }`}
                      />

                      {/* Date label */}
                      <span
                        className={`mt-2 text-[11px] font-medium ${
                          isToday
                            ? "text-emerald-600 dark:text-emerald-400 font-bold"
                            : "text-slate-500 dark:text-zinc-400"
                        }`}
                      >
                        {isToday ? "Today" : dateFormatted}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Category Breakdown Matrix (1 col) */}
            <div className="rounded-xl border border-slate-200/80 dark:border-zinc-800/80 bg-slate-50/30 dark:bg-zinc-900/30 p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="flex items-center gap-2">
                    <Layers className="h-4 w-4 text-purple-500" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                      Category Allocation (Month)
                    </h3>
                  </div>
                  <span className="text-xs text-slate-500 dark:text-zinc-400 font-medium">
                    100% Sum
                  </span>
                </div>

                {data.categoryDistribution.length === 0 ? (
                  <div className="flex h-36 items-center justify-center text-xs text-slate-400 dark:text-zinc-500">
                    No transactions recorded this month
                  </div>
                ) : (
                  <div className="space-y-3.5 mt-2">
                    {data.categoryDistribution.map((item) => {
                      const color = CATEGORY_COLORS[item.category] || CATEGORY_COLORS.Other;
                      return (
                        <div key={item.category} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-800 dark:text-zinc-200">
                              {item.category}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-slate-500 dark:text-zinc-400">
                                Rs. {item.totalPKR.toLocaleString()}
                              </span>
                              <span
                                className={`rounded px-1.5 py-0.2 text-[10px] font-bold ${color.bg} ${color.text}`}
                              >
                                {item.percentage}%
                              </span>
                            </div>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-zinc-800">
                            <div
                              style={{ width: `${item.percentage}%` }}
                              className={`h-full rounded-full ${color.bar}`}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="mt-4 rounded-lg bg-emerald-500/5 dark:bg-emerald-500/10 border border-emerald-500/20 p-2.5 text-[11px] text-emerald-800 dark:text-emerald-300 flex items-center justify-between">
                <span>Inbound credits auto-rejected</span>
                <span className="font-bold">Zero-Leakage Invariant</span>
              </div>
            </div>
          </div>

          {/* Recent Transactions Table */}
          <div className="rounded-xl border border-slate-200/80 dark:border-zinc-800/80 overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800 bg-slate-50/50 dark:bg-zinc-900/50 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Receipt className="h-4 w-4 text-emerald-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  Recent Telemetry Ledger
                </h3>
                <span className="rounded-full bg-slate-200 dark:bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  {filteredTransactions.length} records
                </span>
              </div>

              {/* Search Bar */}
              <div className="relative w-full sm:w-64">
                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search merchant, category..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            {filteredTransactions.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400 dark:text-zinc-500">
                No expense records match the criteria. Use "Quick Add / Scan" to record your first
                Pakistani FinTech transaction.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-100 dark:border-zinc-800 bg-slate-50/30 dark:bg-zinc-900/30 text-slate-500 dark:text-zinc-400 font-medium">
                    <tr>
                      <th className="px-5 py-3">Merchant / Payee</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3">Payment Method</th>
                      <th className="px-4 py-3">Date / Time</th>
                      <th className="px-4 py-3 text-right">Amount</th>
                      <th className="px-4 py-3 text-center">Audit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/60">
                    {filteredTransactions.map((tx) => {
                      const catColor =
                        CATEGORY_COLORS[tx.category] || CATEGORY_COLORS.Other;
                      const pmBadge =
                        PAYMENT_METHOD_BADGES[tx.payment_method] ||
                        PAYMENT_METHOD_BADGES.Card;

                      return (
                        <tr
                          key={tx.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-zinc-900/50 transition-colors"
                        >
                          <td className="px-5 py-3">
                            <div className="font-semibold text-slate-900 dark:text-zinc-100">
                              {tx.merchant}
                            </div>
                            <div className="text-[11px] text-slate-400 dark:text-zinc-500 truncate max-w-xs">
                              {tx.description}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${catColor.bg} ${catColor.text}`}
                            >
                              {tx.category}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold ${pmBadge.badgeClass}`}
                            >
                              {pmBadge.label}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-500 dark:text-zinc-400">
                            {tx.created_at.replace("T", " ").slice(0, 16)}
                          </td>
                          <td className="px-4 py-3 text-right font-bold text-slate-900 dark:text-zinc-50">
                            {tx.currency === "PKR" ? "Rs. " : "$"}
                            {tx.amount.toLocaleString("en-US", {
                              minimumFractionDigits: tx.currency === "USD" ? 2 : 0,
                            })}
                          </td>
                          <td className="px-4 py-3 text-center">
                            <button
                              onClick={() => setInspectedExpense(tx)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2 py-1 text-[10px] font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-900 transition-colors"
                            >
                              <FileText className="h-3 w-3" /> Audit
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Quick Add / Multimodal Ingestion Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-6 shadow-xl animate-in fade-in zoom-in duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 pb-4">
              <div className="flex items-center gap-2">
                <Receipt className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-base font-bold text-slate-900 dark:text-zinc-50">
                  Record Financial Transaction
                </h3>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Mode Selector Tabs */}
            <div className="mt-4 flex rounded-lg bg-slate-100 dark:bg-zinc-900 p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => {
                  setAddMode("sms");
                  setFormFeedback(null);
                }}
                className={`flex-1 rounded-md py-1.5 transition-colors ${
                  addMode === "sms"
                    ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-sm"
                    : "text-slate-500 hover:text-slate-900 dark:text-zinc-400"
                }`}
              >
                SMS / Raw Text
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddMode("image");
                  setFormFeedback(null);
                }}
                className={`flex-1 rounded-md py-1.5 transition-colors ${
                  addMode === "image"
                    ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-sm"
                    : "text-slate-500 hover:text-slate-900 dark:text-zinc-400"
                }`}
              >
                Receipt Photo
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddMode("manual");
                  setFormFeedback(null);
                }}
                className={`flex-1 rounded-md py-1.5 transition-colors ${
                  addMode === "manual"
                    ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-sm"
                    : "text-slate-500 hover:text-slate-900 dark:text-zinc-400"
                }`}
              >
                Manual Form
              </button>
            </div>

            {/* Feedback Alert */}
            {formFeedback && (
              <div
                className={`mt-4 rounded-lg p-3 text-xs flex items-center gap-2 ${
                  formFeedback.type === "success"
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
                    : formFeedback.type === "warning"
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                    : "bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30"
                }`}
              >
                {formFeedback.type === "success" ? (
                  <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
                ) : (
                  <AlertCircle className="h-4 w-4 flex-shrink-0" />
                )}
                <span>{formFeedback.message}</span>
              </div>
            )}

            <form onSubmit={handleQuickAddSubmit} className="mt-4 space-y-4">
              {/* SMS Mode */}
              {addMode === "sms" && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300 mb-1.5">
                    Forwarded Bank / Telco SMS Text:
                  </label>
                  <textarea
                    rows={4}
                    value={rawText}
                    onChange={(e) => setRawText(e.target.value)}
                    placeholder="e.g. You spent Rs. 1,450 at Al-Fatah using your physical card ending in 1234 or TID: 9876543210. Paid Rs. 350 to Careem."
                    className="w-full rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3 text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none"
                  />
                  <p className="mt-1.5 text-[11px] text-slate-400 dark:text-zinc-500">
                    Supports SadaPay, EasyPaisa, JazzCash, NayaPay, Raast, Meezan Bank, and HBL.
                  </p>
                </div>
              )}

              {/* Receipt Image Mode */}
              {addMode === "image" && (
                <div className="space-y-3">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    Upload Physical Receipt / Bill Photo:
                  </label>
                  <div className="flex flex-col items-center justify-center border-2 border-dashed border-slate-200 dark:border-zinc-800 rounded-xl p-4 bg-slate-50/50 dark:bg-zinc-900/50 hover:bg-slate-100/50 transition-colors">
                    {filePreview ? (
                      <div className="relative w-full max-h-48 overflow-hidden rounded-lg flex items-center justify-center">
                        <img
                          src={filePreview}
                          alt="Receipt Preview"
                          className="max-h-44 object-contain rounded-md"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setReceiptFile(null);
                            setFilePreview(null);
                          }}
                          className="absolute top-2 right-2 rounded-full bg-black/60 p-1 text-white hover:bg-black"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <label className="flex flex-col items-center cursor-pointer">
                        <Upload className="h-8 w-8 text-slate-400 mb-1" />
                        <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          Click to browse image
                        </span>
                        <span className="text-[11px] text-slate-400">PNG, JPG, or WebP</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleFileChange}
                          className="hidden"
                        />
                      </label>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400 mb-1">
                      Optional Caption / Notes:
                    </label>
                    <input
                      type="text"
                      value={rawText}
                      onChange={(e) => setRawText(e.target.value)}
                      placeholder="e.g. Lunch with team or fuel bill"
                      className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400"
                    />
                  </div>
                </div>
              )}

              {/* Manual Entry Mode */}
              {addMode === "manual" && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                        Amount:
                      </label>
                      <input
                        type="number"
                        step="any"
                        required
                        value={manualForm.amount}
                        onChange={(e) =>
                          setManualForm({ ...manualForm, amount: e.target.value })
                        }
                        placeholder="1450"
                        className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                        Currency:
                      </label>
                      <select
                        value={manualForm.currency}
                        onChange={(e) =>
                          setManualForm({
                            ...manualForm,
                            currency: e.target.value as "PKR" | "USD",
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                      >
                        <option value="PKR">PKR (Pakistani Rupee)</option>
                        <option value="USD">USD (US Dollar)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                        Merchant:
                      </label>
                      <input
                        type="text"
                        required
                        value={manualForm.merchant}
                        onChange={(e) =>
                          setManualForm({ ...manualForm, merchant: e.target.value })
                        }
                        placeholder="Al-Fatah or Careem"
                        className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                        Category:
                      </label>
                      <select
                        value={manualForm.category}
                        onChange={(e) =>
                          setManualForm({
                            ...manualForm,
                            category: e.target.value as ExpenseCategory,
                          })
                        }
                        className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                      >
                        <option value="Food">Food</option>
                        <option value="Transport">Transport</option>
                        <option value="Groceries">Groceries</option>
                        <option value="Tech">Tech</option>
                        <option value="Bills">Bills</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                      Payment Method:
                    </label>
                    <select
                      value={manualForm.payment_method}
                      onChange={(e) =>
                        setManualForm({
                          ...manualForm,
                          payment_method: e.target.value as PaymentMethod,
                        })
                      }
                      className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                    >
                      <option value="SadaPay">SadaPay</option>
                      <option value="EasyPaisa">EasyPaisa</option>
                      <option value="JazzCash">JazzCash</option>
                      <option value="NayaPay">NayaPay</option>
                      <option value="Card">Debit / Credit Card</option>
                      <option value="BankTransfer">Raast / Bank Transfer</option>
                      <option value="Cash">Cash</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300 mb-1">
                      Description:
                    </label>
                    <input
                      type="text"
                      value={manualForm.description}
                      onChange={(e) =>
                        setManualForm({ ...manualForm, description: e.target.value })
                      }
                      placeholder="Short context"
                      className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 text-xs font-semibold shadow-sm transition-colors disabled:opacity-50"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Record Transaction
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Raw Receipt & Cryptographic Audit Modal */}
      {inspectedExpense && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 p-6 shadow-xl animate-in fade-in zoom-in duration-150">
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800 pb-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-5 w-5 text-emerald-500" />
                <h3 className="text-base font-bold text-slate-900 dark:text-zinc-50">
                  Transaction Audit & Cryptographic Trace
                </h3>
              </div>
              <button
                onClick={() => setInspectedExpense(null)}
                className="rounded-lg p-1 text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-xs">
              {/* Id & Hash */}
              <div className="rounded-lg bg-slate-50 dark:bg-zinc-900 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">UUIDv7 Identifier:</span>
                  <code className="text-[11px] font-mono text-slate-900 dark:text-zinc-200">
                    {inspectedExpense.id}
                  </code>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-500 font-medium">SHA-256 Content Hash:</span>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(inspectedExpense.content_hash)}
                    className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-600 dark:text-emerald-400 hover:underline"
                    title="Click to copy hash"
                  >
                    <span>{inspectedExpense.content_hash.slice(0, 16)}...</span>
                    <Copy className="h-3 w-3" />
                    {copiedHash && <span className="text-xs">Copied!</span>}
                  </button>
                </div>
              </div>

              {/* Transaction Details */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-slate-500 block mb-0.5">Amount:</span>
                  <span className="font-bold text-slate-900 dark:text-zinc-100 text-sm">
                    {inspectedExpense.currency} {inspectedExpense.amount.toLocaleString()}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block mb-0.5">Merchant:</span>
                  <span className="font-semibold text-slate-900 dark:text-zinc-100">
                    {inspectedExpense.merchant}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block mb-0.5">Category:</span>
                  <span className="font-semibold text-slate-900 dark:text-zinc-100">
                    {inspectedExpense.category}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block mb-0.5">Payment Method:</span>
                  <span className="font-semibold text-slate-900 dark:text-zinc-100">
                    {inspectedExpense.payment_method}
                  </span>
                </div>
              </div>

              {/* Raw Ingestion Payload */}
              {inspectedExpense.raw_text && (
                <div>
                  <span className="text-slate-500 block mb-1 font-medium">
                    Raw Ingestion Telemetry / SMS:
                  </span>
                  <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900/80 p-3 text-[11px] font-mono text-slate-800 dark:text-zinc-200 break-words max-h-28 overflow-y-auto">
                    {inspectedExpense.raw_text}
                  </div>
                </div>
              )}

              {/* Visual Receipt Link */}
              {inspectedExpense.receipt_url && (
                <div>
                  <span className="text-slate-500 block mb-1 font-medium">Visual Receipt:</span>
                  <a
                    href={inspectedExpense.receipt_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold hover:underline"
                  >
                    <ImageIcon className="h-4 w-4" /> View Stored Receipt Asset
                  </a>
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end border-t border-slate-100 dark:border-zinc-800 pt-3">
              <button
                type="button"
                onClick={() => setInspectedExpense(null)}
                className="rounded-lg bg-slate-900 dark:bg-zinc-100 text-white dark:text-zinc-900 px-4 py-1.5 text-xs font-semibold"
              >
                Close Audit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
