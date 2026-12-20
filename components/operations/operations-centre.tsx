"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Activity,
  AlertOctagon,
  Bookmark,
  Cable,
  CheckCircle2,
  Cpu,
  FileCheck2,
  Gauge,
  KeyRound,
  LayoutDashboard,
  Radio,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  Terminal,
  Wifi,
  Workflow,
  Zap,
} from "lucide-react";
import {
  TodayOperationalSummary,
  OperationalPlanDAG,
  ApprovalCard,
  MemoryItem,
  AutomationWorkflow,
  EvidenceArtifact,
  AuditLogEntry,
  DeviceSession,
  CircuitBreakerState,
  DeviceLeaseScope,
  MemoryCategory,
} from "@/lib/operations/types";
import { TodayView } from "./today-view";
import { CommandView } from "./command-view";
import { MemoryView } from "./memory-view";
import { AutomationsView } from "./automations-view";
import { EvidenceView } from "./evidence-view";
import { RemoteView } from "./remote-view";

export type OperationalCenterTab =
  | "today"
  | "command"
  | "memory"
  | "automations"
  | "evidence"
  | "remote";

interface OperationsCenterProps {
  initialTab?: OperationalCenterTab;
}

export function OperationsCenter({ initialTab = "today" }: OperationsCenterProps) {
  const [activeTab, setActiveTab] = useState<OperationalCenterTab>(initialTab);
  const [loading, setLoading] = useState(true);
  const [sseConnected, setSseConnected] = useState(false);
  const [commandInput, setCommandInput] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const [dispatchStatus, setDispatchStatus] = useState<string | null>(null);

  // Operational Views State
  const [todaySummary, setTodaySummary] = useState<TodayOperationalSummary | null>(null);
  const [plans, setPlans] = useState<OperationalPlanDAG[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<ApprovalCard[]>([]);
  const [memoryItems, setMemoryItems] = useState<MemoryItem[]>([]);
  const [workflows, setWorkflows] = useState<AutomationWorkflow[]>([]);
  const [panicActive, setPanicActive] = useState(false);
  const [artifacts, setArtifacts] = useState<EvidenceArtifact[]>([]);
  const [auditLog, setAuditLog] = useState<AuditLogEntry[]>([]);
  const [chainVerification, setChainVerification] = useState<{
    valid: boolean;
    brokenAtIndex?: number;
    totalChecked: number;
  }>({ valid: true, totalChecked: 0 });
  const [devices, setDevices] = useState<DeviceSession[]>([]);

  // Fetch full state from server
  const refreshState = useCallback(async () => {
    try {
      const res = await fetch("/api/operations/views");
      if (!res.ok) return;
      const data = await res.json();
      if (data.today) setTodaySummary(data.today);
      if (data.command?.plans) setPlans(data.command.plans);
      if (data.command?.pendingApprovals) setPendingApprovals(data.command.pendingApprovals);
      if (data.memory) setMemoryItems(data.memory);
      if (data.automations?.workflows) setWorkflows(data.automations.workflows);
      if (data.automations?.panicActive !== undefined) setPanicActive(data.automations.panicActive);
      if (data.evidence?.artifacts) setArtifacts(data.evidence.artifacts);
      if (data.evidence?.auditLog) setAuditLog(data.evidence.auditLog);
      if (data.evidence?.chainVerification) setChainVerification(data.evidence.chainVerification);
      if (data.remote?.devices) setDevices(data.remote.devices);
    } catch {
      // Offline fallback
    } finally {
      setLoading(false);
    }
  }, []);

  // Real-Time SSE Subscription
  useEffect(() => {
    refreshState();

    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource("/api/operations/events");
      eventSource.onopen = () => setSseConnected(true);
      eventSource.onerror = () => setSseConnected(false);

      eventSource.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "INITIAL_SNAPSHOT") {
            if (msg.payload.today) setTodaySummary(msg.payload.today);
            if (msg.payload.recentPlans) setPlans(msg.payload.recentPlans);
            if (msg.payload.pendingApprovals) setPendingApprovals(msg.payload.pendingApprovals);
            if (msg.payload.panicActive !== undefined) setPanicActive(msg.payload.panicActive);
          } else if (msg.type === "DAG_UPDATED" || msg.type === "APPROVAL_REQUESTED" || msg.type === "APPROVAL_RESOLVED") {
            refreshState();
          } else if (msg.type === "PANIC_STATE_CHANGED") {
            setPanicActive(Boolean(msg.payload?.active));
            refreshState();
          } else if (msg.type === "AUDIT_LOGGED") {
            refreshState();
          }
        } catch {
          // Non-JSON frame
        }
      };
    } catch {
      setSseConnected(false);
    }

    return () => {
      eventSource?.close();
    };
  }, [refreshState]);

  // Command Ingress Dispatcher
  const handleSendCommand = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!commandInput.trim()) return;

    setDispatching(true);
    setDispatchStatus(null);
    try {
      const res = await fetch("/api/operations/ingress", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          channel: "DESKTOP",
          senderId: "desktop_operator",
          rawInput: commandInput.trim(),
        }),
      });
      const data = await res.json();
      if (data.message) {
        setDispatchStatus(data.message);
      }
      setCommandInput("");
      await refreshState();
      if (data.action === "PIPELINE_LAUNCHED" || data.action === "ORCHESTRATED_JOB") {
        setActiveTab("command");
      }
    } catch (err: any) {
      setDispatchStatus(`Ingress error: ${err.message}`);
    } finally {
      setDispatching(false);
    }
  };

  // Actions
  const handleLaunchPrepareMorning = () => {
    setCommandInput("prepare tomorrow morning");
    setTimeout(() => {
      handleSendCommand();
    }, 50);
  };

  const handleApproveAction = async (approvalId: string, pin: string) => {
    const res = await fetch("/api/operations/approval", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approvalId, pin }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.message || "Approval rejected");
    }
    await refreshState();
  };

  const handleRejectAction = async (approvalId: string, reason: string) => {
    await fetch("/api/operations/approval", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approvalId, action: "REJECT", reason }),
    });
    await refreshState();
  };

  const handleReplayPlan = async (planId: string) => {
    await refreshState();
  };

  const handleUpsertMemory = async (item: { category: MemoryCategory; key: string; value: string; source: string }) => {
    await fetch("/api/operations/memory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(item),
    });
    await refreshState();
  };

  const handleOverrideMemory = async (id: string, newValue: string) => {
    await fetch("/api/operations/memory", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, newValue }),
    });
    await refreshState();
  };

  const handleSoftDeleteMemory = async (id: string) => {
    await fetch(`/api/operations/memory?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    await refreshState();
  };

  const handleToggleCircuitBreaker = async (id: string, state: CircuitBreakerState) => {
    await fetch("/api/operations/automations", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, state }),
    });
    await refreshState();
  };

  const handleTriggerPanic = async () => {
    await fetch("/api/operations/panic", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "TRIGGER", reason: "Operator Emergency Stop" }),
    });
    await refreshState();
  };

  const handleResetPanic = async () => {
    await fetch("/api/operations/panic", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "RESET" }),
    });
    await refreshState();
  };

  const handleUpdateDeviceLease = async (deviceId: string, leaseScope: DeviceLeaseScope, revoked?: boolean) => {
    await refreshState();
  };

  const tabs: Array<{ id: OperationalCenterTab; label: string; icon: typeof Activity; badge?: number }> = [
    { id: "today", label: "Today", icon: LayoutDashboard },
    {
      id: "command",
      label: "Command",
      icon: Terminal,
      badge: pendingApprovals.length > 0 ? pendingApprovals.length : undefined,
    },
    { id: "memory", label: "Memory", icon: Bookmark, badge: memoryItems.length },
    { id: "automations", label: "Automations", icon: Workflow },
    { id: "evidence", label: "Evidence", icon: FileCheck2 },
    { id: "remote", label: "Remote", icon: Cable },
  ];

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col font-sans selection:bg-indigo-500 selection:text-white">
      {/* 1. Global Navigation Bar */}
      <header className="sticky top-0 z-40 bg-zinc-950/90 backdrop-blur-md border-b border-zinc-800/80 px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-indigo-600 rounded-lg text-white shadow-md shadow-indigo-600/30">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-bold text-sm tracking-wide text-zinc-100">PERSONAL OPERATIONS CENTRE</h1>
              <span className="text-[10px] font-mono px-1.5 py-0.5 bg-zinc-800 text-zinc-400 rounded border border-zinc-700">
                PALADIN v1.0
              </span>
            </div>
            <div className="text-[11px] text-zinc-400 flex items-center gap-2">
              <span className="flex items-center gap-1">
                <Wifi className={`w-3 h-3 ${sseConnected ? "text-emerald-400" : "text-amber-400"}`} />
                {sseConnected ? "SSE Real-Time Sync" : "Polling"}
              </span>
              <span>•</span>
              <span>SQLite WAL Local-First</span>
            </div>
          </div>
        </div>

        {/* Operational View Switcher Tabs — wraps instead of overflowing on phones */}
        <nav className="flex flex-wrap items-center gap-1 bg-zinc-900/90 border border-zinc-800 p-1 rounded-xl max-w-full overflow-hidden">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  isActive
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "bg-transparent text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
                {tab.badge !== undefined && (
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono font-bold ${
                      isActive ? "bg-white/20 text-white" : "bg-zinc-800 text-amber-400 border border-amber-800/60"
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Quick Actions & Panic State */}
        <div className="flex items-center gap-2">
          {panicActive ? (
            <button
              onClick={handleResetPanic}
              className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer animate-pulse"
            >
              <ShieldAlert className="w-3.5 h-3.5" /> PANIC ACTIVE
            </button>
          ) : (
            <button
              onClick={handleTriggerPanic}
              title="Global Panic Kill-Switch"
              className="px-3 py-1.5 bg-zinc-900 hover:bg-red-950 hover:text-red-300 text-zinc-400 border border-zinc-800 hover:border-red-800 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1"
            >
              <AlertOctagon className="w-3.5 h-3.5" /> Panic
            </button>
          )}

          <button
            onClick={refreshState}
            title="Refresh All Operations State"
            className="p-2 bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-800 rounded-lg transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* 2. Main Content Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-6 pb-28">
        {activeTab === "today" && (
          <TodayView
            summary={todaySummary}
            onLaunchPrepareMorning={handleLaunchPrepareMorning}
            onNavigateToCommand={() => setActiveTab("command")}
          />
        )}

        {activeTab === "command" && (
          <CommandView
            plans={plans}
            pendingApprovals={pendingApprovals}
            onApproveAction={handleApproveAction}
            onRejectAction={handleRejectAction}
            onReplayPlan={handleReplayPlan}
          />
        )}

        {activeTab === "memory" && (
          <MemoryView
            items={memoryItems}
            onUpsertItem={handleUpsertMemory}
            onOverrideItem={handleOverrideMemory}
            onSoftDeleteItem={handleSoftDeleteMemory}
          />
        )}

        {activeTab === "automations" && (
          <AutomationsView
            workflows={workflows}
            panicActive={panicActive}
            onToggleCircuitBreaker={handleToggleCircuitBreaker}
            onTriggerPanic={handleTriggerPanic}
            onResetPanic={handleResetPanic}
          />
        )}

        {activeTab === "evidence" && (
          <EvidenceView
            artifacts={artifacts}
            auditLog={auditLog}
            chainVerification={chainVerification}
          />
        )}

        {activeTab === "remote" && (
          <RemoteView devices={devices} onUpdateLease={handleUpdateDeviceLease} />
        )}
      </main>

      {/* 3. Universal Message Ingress Command Deck (Bottom Fixed Bar) */}
      <div className="fixed bottom-0 left-0 right-0 z-30 bg-zinc-950/95 backdrop-blur-md border-t border-zinc-800 px-6 py-3">
        <div className="max-w-4xl mx-auto space-y-2">
          {dispatchStatus && (
            <div className="text-xs px-3 py-1.5 bg-zinc-900 border border-zinc-800 rounded-lg text-zinc-300 font-mono flex items-center justify-between">
              <span>{dispatchStatus}</span>
              <button
                onClick={() => setDispatchStatus(null)}
                className="text-zinc-500 hover:text-zinc-300 text-xs ml-2 cursor-pointer"
              >
                ✕
              </button>
            </div>
          )}

          <form onSubmit={handleSendCommand} className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                placeholder='Enter operational intent (e.g. "prepare tomorrow morning", "STATUS", "APPROVE <PIN>", "PANIC")...'
                value={commandInput}
                onChange={(e) => setCommandInput(e.target.value)}
                disabled={dispatching}
                className="w-full pl-4 pr-10 py-2.5 bg-zinc-900/90 border border-zinc-800 text-zinc-100 text-xs rounded-xl focus:outline-none focus:border-indigo-500 font-mono"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-zinc-500 font-mono">
                DESKTOP IPC
              </span>
            </div>

            <button
              type="submit"
              disabled={dispatching || !commandInput.trim()}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" /> {dispatching ? "Routing..." : "Dispatch Intent"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
