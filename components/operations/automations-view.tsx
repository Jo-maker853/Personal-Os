"use client";

import React, { useState } from "react";
import {
  AlertOctagon,
  CalendarClock,
  Clock,
  Coins,
  Pause,
  Play,
  RotateCcw,
  Shield,
  ShieldAlert,
  Sliders,
  Workflow,
  XCircle,
} from "lucide-react";
import { AutomationWorkflow, CircuitBreakerState } from "@/lib/operations/types";

interface AutomationsViewProps {
  workflows: AutomationWorkflow[];
  panicActive: boolean;
  onToggleCircuitBreaker: (id: string, state: CircuitBreakerState) => Promise<void>;
  onTriggerPanic: () => Promise<void>;
  onResetPanic: () => Promise<void>;
}

export function AutomationsView({
  workflows,
  panicActive,
  onToggleCircuitBreaker,
  onTriggerPanic,
  onResetPanic,
}: AutomationsViewProps) {
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const handleToggle = async (id: string, currentState: CircuitBreakerState) => {
    setSubmittingId(id);
    const nextState: CircuitBreakerState = currentState === "ACTIVE" ? "PAUSED" : "ACTIVE";
    try {
      await onToggleCircuitBreaker(id, nextState);
    } finally {
      setSubmittingId(null);
    }
  };

  const handleRevoke = async (id: string) => {
    setSubmittingId(id);
    try {
      await onToggleCircuitBreaker(id, "REVOKED");
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Global Panic Kill-Switch Banner */}
      <div
        className={`rounded-xl p-6 border shadow-lg transition-all ${
          panicActive
            ? "bg-red-950/90 border-red-600 text-red-100"
            : "bg-zinc-900/90 border-zinc-800 text-zinc-100"
        }`}
      >
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`p-3 rounded-xl border ${
                panicActive
                  ? "bg-red-900/80 text-white border-red-500 animate-pulse"
                  : "bg-zinc-800/80 text-zinc-400 border-zinc-700"
              }`}
            >
              <AlertOctagon className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold">Global Panic &amp; Circuit Breaker Master Switch</h3>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold uppercase tracking-wider ${
                    panicActive
                      ? "bg-red-600 text-white animate-bounce"
                      : "bg-zinc-800 text-zinc-400 border border-zinc-700"
                  }`}
                >
                  {panicActive ? "ENGAGED" : "ARMED (STANDBY)"}
                </span>
              </div>
              <p className="text-xs text-zinc-400 mt-0.5 max-w-2xl">
                Software kill-switch that immediately halts all active cron workers, revokes running
                actuation leases, and locks down the operations execution plane.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {panicActive ? (
              <button
                onClick={onResetPanic}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg transition-colors shadow-sm flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" /> Reset Panic Switch
              </button>
            ) : (
              <button
                onClick={onTriggerPanic}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg transition-colors shadow-md flex items-center gap-1.5 cursor-pointer"
              >
                <ShieldAlert className="w-4 h-4" /> TRIGGER EMERGENCY PANIC
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2. Automations Grid & Capability Governance */}
      <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
          <div>
            <h3 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <Workflow className="w-4 h-4 text-indigo-400" />
              Scheduled &amp; Event-Triggered Automation Matrix
            </h3>
            <p className="text-xs text-zinc-500 mt-0.5">
              Enforces capability token scoping, runtime cost caps, and granular per-workflow circuit breakers.
            </p>
          </div>
          <span className="text-xs text-zinc-500 font-mono">{workflows.length} configured</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {workflows.map((wf) => {
            const isRevoked = wf.circuitBreakerState === "REVOKED";
            const isPaused = wf.circuitBreakerState === "PAUSED" || panicActive;
            return (
              <div
                key={wf.id}
                className={`bg-zinc-950/70 border rounded-xl p-4 flex flex-col justify-between space-y-4 transition-colors ${
                  isRevoked
                    ? "border-zinc-800 opacity-60"
                    : isPaused
                    ? "border-amber-700/60 bg-amber-950/10"
                    : "border-zinc-800 hover:border-zinc-700"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold uppercase ${
                        wf.triggerType === "CRON"
                          ? "bg-indigo-950 text-indigo-300 border border-indigo-800/60"
                          : "bg-purple-950 text-purple-300 border border-purple-800/60"
                      }`}
                    >
                      {wf.triggerType} {wf.scheduleExpression || wf.eventTopic}
                    </span>

                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold uppercase ${
                        isRevoked
                          ? "bg-red-950 text-red-400 border border-red-800"
                          : isPaused
                          ? "bg-amber-950 text-amber-300 border border-amber-800"
                          : "bg-emerald-950 text-emerald-400 border border-emerald-800"
                      }`}
                    >
                      {wf.circuitBreakerState}
                    </span>
                  </div>

                  <h4 className="text-sm font-bold text-zinc-100">{wf.name}</h4>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">{wf.description}</p>
                </div>

                <div className="space-y-3 pt-3 border-t border-zinc-800/80 text-xs">
                  <div>
                    <div className="text-[10px] text-zinc-500 uppercase font-semibold mb-1">
                      Granted Capability Tokens
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {wf.grantedCapabilityTokens.map((t, i) => (
                        <span
                          key={i}
                          className="px-1.5 py-0.5 bg-zinc-900 border border-zinc-800 text-zinc-300 text-[10px] font-mono rounded"
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono">
                    <span className="flex items-center gap-1">
                      <Coins className="w-3.5 h-3.5 text-zinc-500" /> Max Spend: ${wf.maxSpendUsd.toFixed(2)}
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-zinc-500" /> Runs: {wf.runCount}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      onClick={() => handleToggle(wf.id, wf.circuitBreakerState)}
                      disabled={submittingId === wf.id || isRevoked}
                      className={`flex-1 py-1.5 rounded text-xs font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer disabled:opacity-40 ${
                        wf.circuitBreakerState === "ACTIVE"
                          ? "bg-amber-950 hover:bg-amber-900 text-amber-200 border border-amber-800"
                          : "bg-emerald-950 hover:bg-emerald-900 text-emerald-200 border border-emerald-800"
                      }`}
                    >
                      {wf.circuitBreakerState === "ACTIVE" ? (
                        <>
                          <Pause className="w-3 h-3" /> Pause
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3" /> Resume
                        </>
                      )}
                    </button>
                    {!isRevoked && (
                      <button
                        onClick={() => handleRevoke(wf.id)}
                        disabled={submittingId === wf.id}
                        title="Permanently Revoke Workflow Capabilities"
                        className="p-1.5 text-zinc-500 hover:text-red-400 border border-zinc-800 hover:border-red-800/60 rounded transition-colors cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
