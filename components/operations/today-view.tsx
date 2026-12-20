"use client";

import React from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Cpu,
  Flame,
  Gauge,
  ListTodo,
  ShieldAlert,
  Sparkles,
  Zap,
} from "lucide-react";
import { TodayOperationalSummary, UrgentCommitment } from "@/lib/operations/types";

interface TodayViewProps {
  summary: TodayOperationalSummary | null;
  onLaunchPrepareMorning: () => void;
  onNavigateToCommand: () => void;
}

export function TodayView({ summary, onLaunchPrepareMorning, onNavigateToCommand }: TodayViewProps) {
  if (!summary) {
    return (
      <div className="p-8 text-center text-zinc-400">
        <Clock className="w-8 h-8 mx-auto mb-2 animate-spin text-indigo-500" />
        <p>Rehydrating Today executive triage and telemetry...</p>
      </div>
    );
  }

  const { urgentCommitments, oneBestNextAction, activeTelemetry } = summary;

  return (
    <div className="space-y-6">
      {/* Top Banner: Velocity & Panic Telemetry */}
      {activeTelemetry.panicActive && (
        <div className="bg-red-950/80 border border-red-700/80 rounded-xl p-4 flex items-center justify-between text-red-200">
          <div className="flex items-center gap-3">
            <ShieldAlert className="w-6 h-6 text-red-400 animate-pulse" />
            <div>
              <h4 className="font-semibold text-sm">GLOBAL PANIC KILL-SWITCH ACTIVE</h4>
              <p className="text-xs text-red-300">All autonomous worker leases and cron routines are halted.</p>
            </div>
          </div>
        </div>
      )}

      {/* 1. Active Telemetry Header */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-4 flex items-center justify-between shadow-sm">
          <div>
            <div className="text-xs text-zinc-400 uppercase tracking-wider font-semibold">Active Jobs</div>
            <div className="text-2xl font-bold text-zinc-100 mt-1">{activeTelemetry.activeJobCount}</div>
            <div className="text-xs text-zinc-500 mt-0.5">{activeTelemetry.totalJobs} total lifetime missions</div>
          </div>
          <div className="p-3 bg-indigo-950/60 text-indigo-400 rounded-lg border border-indigo-800/50">
            <Zap className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-4 flex items-center justify-between shadow-sm">
          <div>
            <div className="text-xs text-zinc-400 uppercase tracking-wider font-semibold">Decision Gate</div>
            <div className="text-2xl font-bold text-amber-400 mt-1">{activeTelemetry.pendingApprovalsCount}</div>
            <div className="text-xs text-zinc-500 mt-0.5">Pending cryptographic PINs</div>
          </div>
          <div className="p-3 bg-amber-950/60 text-amber-400 rounded-lg border border-amber-800/50">
            <AlertTriangle className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-4 flex items-center justify-between shadow-sm">
          <div>
            <div className="text-xs text-zinc-400 uppercase tracking-wider font-semibold">Execution State</div>
            <div className="text-sm font-semibold text-zinc-200 mt-2 truncate max-w-[140px]">
              {activeTelemetry.currentRunningTool || "Idle (Standing By)"}
            </div>
            <div className="text-xs text-emerald-400 mt-0.5 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              {activeTelemetry.activeProgressPct}% progress
            </div>
          </div>
          <div className="p-3 bg-emerald-950/60 text-emerald-400 rounded-lg border border-emerald-800/50">
            <Gauge className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-4 flex items-center justify-between shadow-sm">
          <div>
            <div className="text-xs text-zinc-400 uppercase tracking-wider font-semibold">Compute Budget</div>
            <div className="text-2xl font-bold text-zinc-100 mt-1">${activeTelemetry.consumedComputeBudgetUsd.toFixed(2)}</div>
            <div className="text-xs text-zinc-500 mt-0.5">Local WAL / zero cloud leak</div>
          </div>
          <div className="p-3 bg-zinc-800/60 text-zinc-400 rounded-lg border border-zinc-700/50">
            <Cpu className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* 2. One Best Next Action (Executive Velocity) */}
      <div className="bg-gradient-to-br from-indigo-950/40 via-zinc-900 to-zinc-900/90 border border-indigo-800/60 rounded-xl p-6 shadow-md relative overflow-hidden">
        <div className="absolute top-0 right-0 transform translate-x-4 -translate-y-4 w-40 h-40 bg-indigo-600/10 rounded-full blur-2xl pointer-events-none" />

        <div className="flex items-center gap-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider mb-2">
          <Sparkles className="w-4 h-4" />
          One Best Next Action
        </div>

        <h2 className="text-xl font-bold text-zinc-100 mb-2">{oneBestNextAction.title}</h2>
        <p className="text-sm text-zinc-300 mb-4 leading-relaxed max-w-3xl">{oneBestNextAction.rationale}</p>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <span className="px-2.5 py-1 bg-indigo-950/80 text-indigo-300 border border-indigo-800/60 rounded-md font-medium">
            Est. Time: {oneBestNextAction.estimatedMinutes}m
          </span>
          <span className="px-2.5 py-1 bg-emerald-950/80 text-emerald-300 border border-emerald-800/60 rounded-md font-medium flex items-center gap-1">
            <Flame className="w-3.5 h-3.5" /> Energy Fit: {oneBestNextAction.energyFit}
          </span>
          <span className="px-2.5 py-1 bg-zinc-800 text-zinc-300 rounded-md">
            Dependencies: {oneBestNextAction.dependenciesMet ? "Resolved" : "Pending"}
          </span>

          <div className="ml-auto flex items-center gap-2">
            <button
              onClick={onNavigateToCommand}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-medium text-xs flex items-center gap-1.5 transition-colors shadow-sm cursor-pointer"
            >
              Open Decision Gate <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={onLaunchPrepareMorning}
              className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-lg font-medium text-xs transition-colors border border-zinc-700 cursor-pointer"
            >
              Trigger &quot;Prepare Tomorrow Morning&quot;
            </button>
          </div>
        </div>
      </div>

      {/* 3. Urgent Commitments (<= 24h or P0) */}
      <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-6 shadow-sm">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <ListTodo className="w-5 h-5 text-indigo-400" />
            <h3 className="text-base font-semibold text-zinc-100">
              Urgent Commitments (&le; 24h &amp; P0 Priority)
            </h3>
          </div>
          <span className="text-xs text-zinc-500">Filtered strictly by deadline &amp; priority tier</span>
        </div>

        <div className="space-y-3">
          {urgentCommitments.length === 0 ? (
            <p className="text-sm text-zinc-500 py-4 text-center">No urgent P0 commitments within 24 hours.</p>
          ) : (
            urgentCommitments.map((item) => (
              <div
                key={item.id}
                className="p-3.5 bg-zinc-950/60 border border-zinc-800/80 rounded-lg flex items-center justify-between hover:border-zinc-700 transition-colors"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${
                        item.priority === "CRITICAL"
                          ? "bg-red-950/80 text-red-300 border border-red-800/60"
                          : "bg-amber-950/80 text-amber-300 border border-amber-800/60"
                      }`}
                    >
                      {item.priority}
                    </span>
                    <span className="text-xs font-semibold text-zinc-400">[{item.source}]</span>
                    <h4 className="text-sm font-semibold text-zinc-200">{item.title}</h4>
                  </div>
                  {item.actionableContext && (
                    <p className="text-xs text-zinc-400 pl-1">{item.actionableContext}</p>
                  )}
                </div>

                <div className="text-right text-xs">
                  <div className="text-zinc-400 font-medium">
                    Due: {new Date(item.deadline).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </div>
                  <div className="text-[10px] text-zinc-500">
                    {new Date(item.deadline).toLocaleDateString([], { month: "short", day: "numeric" })}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
