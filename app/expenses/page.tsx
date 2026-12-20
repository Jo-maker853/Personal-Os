import React from "react";
import Link from "next/link";
import { ArrowLeft, Wallet } from "lucide-react";
import { ExpenseAnalyticsCard } from "@/components/ExpenseAnalyticsCard";

export const metadata = {
  title: "Expense Intelligence | Agentic OS",
  description: "Autonomous Personal Financial Receipt and Expense Intelligence module",
};

export default function ExpensesPage() {
  return (
    <div className="min-h-screen bg-slate-100 dark:bg-zinc-950 text-slate-900 dark:text-zinc-50 p-4 sm:p-6 lg:p-8">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Navigation Breadcrumb */}
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 transition-colors"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Control Center
          </Link>
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            <span>Agentic Ledger Live</span>
          </div>
        </div>

        {/* Dashboard Main Visual Surface */}
        <ExpenseAnalyticsCard />
      </div>
    </div>
  );
}
