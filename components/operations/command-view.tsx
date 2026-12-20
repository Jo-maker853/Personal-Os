"use client";

import React, { useState, useEffect } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Code2,
  FileCheck2,
  HelpCircle,
  KeyRound,
  Play,
  RotateCcw,
  Shield,
  Terminal,
  XCircle,
} from "lucide-react";
import {
  OperationalPlanDAG,
  DAGNode,
  ApprovalCard,
  DAGNodeStatus,
} from "@/lib/operations/types";

interface CommandViewProps {
  plans: OperationalPlanDAG[];
  pendingApprovals: ApprovalCard[];
  onApproveAction: (approvalId: string, pin: string) => Promise<void>;
  onRejectAction: (approvalId: string, reason: string) => Promise<void>;
  onReplayPlan: (planId: string) => Promise<void>;
}

export function CommandView({
  plans,
  pendingApprovals,
  onApproveAction,
  onRejectAction,
  onReplayPlan,
}: CommandViewProps) {
  const [selectedPlanId, setSelectedPlanId] = useState<string>(plans[0]?.id || "");
  const [selectedNodeId, setSelectedNodeId] = useState<string>("");
  const [pinInputs, setPinInputs] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activePlan = plans.find((p) => p.id === selectedPlanId) || plans[0];
  const activeNode = activePlan?.nodes.find((n) => n.id === selectedNodeId) || activePlan?.nodes[0];

  useEffect(() => {
    if (!selectedPlanId && plans.length > 0) {
      setSelectedPlanId(plans[0].id);
    }
  }, [plans, selectedPlanId]);

  const handlePinChange = (approvalId: string, val: string) => {
    setPinInputs((prev) => ({ ...prev, [approvalId]: val.toUpperCase() }));
  };

  const handleApprove = async (approvalId: string) => {
    const pin = pinInputs[approvalId] || "";
    if (!pin) {
      setErrorMsg("Please enter the cryptographic approval PIN.");
      return;
    }
    setErrorMsg(null);
    setSubmitting(approvalId);
    try {
      await onApproveAction(approvalId, pin);
    } catch (err: any) {
      setErrorMsg(err.message || "Approval verification failed");
    } finally {
      setSubmitting(null);
    }
  };

  const handleReject = async (approvalId: string) => {
    setErrorMsg(null);
    setSubmitting(approvalId);
    try {
      await onRejectAction(approvalId, "Operator rejected via Decision Gate");
    } catch (err: any) {
      setErrorMsg(err.message || "Rejection failed");
    } finally {
      setSubmitting(null);
    }
  };

  const getNodeStatusBadge = (status: DAGNodeStatus) => {
    switch (status) {
      case "succeeded":
        return <span className="flex items-center gap-1 text-[11px] text-emerald-400 bg-emerald-950/80 border border-emerald-800/60 px-2 py-0.5 rounded font-mono"><CheckCircle2 className="w-3 h-3" /> SUCCEEDED</span>;
      case "running":
        return <span className="flex items-center gap-1 text-[11px] text-indigo-400 bg-indigo-950/80 border border-indigo-800/60 px-2 py-0.5 rounded font-mono animate-pulse"><Play className="w-3 h-3" /> RUNNING</span>;
      case "awaiting_approval":
        return <span className="flex items-center gap-1 text-[11px] text-amber-400 bg-amber-950/80 border border-amber-800/60 px-2 py-0.5 rounded font-mono font-bold animate-bounce"><KeyRound className="w-3 h-3" /> AWAITING HITL PIN</span>;
      case "failed":
        return <span className="flex items-center gap-1 text-[11px] text-red-400 bg-red-950/80 border border-red-800/60 px-2 py-0.5 rounded font-mono"><XCircle className="w-3 h-3" /> FAILED</span>;
      case "compensated":
        return <span className="flex items-center gap-1 text-[11px] text-purple-400 bg-purple-950/80 border border-purple-800/60 px-2 py-0.5 rounded font-mono"><RotateCcw className="w-3 h-3" /> COMPENSATED</span>;
      case "expired_rejected":
        return <span className="flex items-center gap-1 text-[11px] text-zinc-400 bg-zinc-800 border border-zinc-700 px-2 py-0.5 rounded font-mono"><Clock className="w-3 h-3" /> EXPIRED REJECTED</span>;
      default:
        return <span className="flex items-center gap-1 text-[11px] text-zinc-400 bg-zinc-800/80 border border-zinc-700/60 px-2 py-0.5 rounded font-mono">PENDING</span>;
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Two-Phase Cryptographic Approval Surface (Decision Gate) */}
      {pendingApprovals.length > 0 && (
        <div className="bg-amber-950/40 border border-amber-600/80 rounded-xl p-5 shadow-lg relative overflow-hidden">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-amber-400 animate-pulse" />
              <h3 className="text-sm font-bold text-amber-200 uppercase tracking-wide">
                Two-Phase Decision Gate: Cryptographic Human Approval Required
              </h3>
            </div>
            <span className="text-xs bg-amber-900/80 text-amber-300 px-2.5 py-1 rounded font-mono border border-amber-700">
              {pendingApprovals.length} Sensitive Action{pendingApprovals.length > 1 ? "s" : ""} Gated
            </span>
          </div>

          {errorMsg && (
            <div className="mb-3 p-2 bg-red-950 border border-red-800 text-red-300 text-xs rounded">
              {errorMsg}
            </div>
          )}

          <div className="space-y-4">
            {pendingApprovals.map((approval) => (
              <div
                key={approval.approvalId}
                className="bg-zinc-950/80 border border-amber-700/50 rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1 max-w-xl">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 bg-red-950 text-red-300 border border-red-800 text-[10px] font-bold rounded uppercase">
                      {approval.actionCategory}
                    </span>
                    <h4 className="text-sm font-bold text-zinc-100">{approval.actionSummary}</h4>
                  </div>
                  <p className="text-xs text-zinc-400 font-mono">
                    Parameters: {JSON.stringify(approval.parameters)}
                  </p>
                  <div className="text-[11px] text-amber-400/90 flex items-center gap-1.5 pt-1">
                    <Clock className="w-3.5 h-3.5" />
                    Expires: {new Date(approval.expiresAt).toLocaleTimeString()} (10m TTL)
                    {approval.plainPin && (
                      <span className="ml-3 px-2 py-0.5 bg-zinc-800 text-emerald-400 rounded text-[10px] font-mono font-bold">
                        Verification PIN: {approval.plainPin}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="flex flex-col">
                    <input
                      type="text"
                      maxLength={8}
                      placeholder="ENTER PIN"
                      value={pinInputs[approval.approvalId] || ""}
                      onChange={(e) => handlePinChange(approval.approvalId, e.target.value)}
                      className="w-32 px-3 py-1.5 bg-zinc-900 border border-amber-600/70 text-zinc-100 rounded text-center font-mono text-sm uppercase tracking-widest focus:outline-none focus:border-amber-400"
                    />
                  </div>
                  <button
                    onClick={() => handleApprove(approval.approvalId)}
                    disabled={submitting === approval.approvalId}
                    className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded font-semibold text-xs transition-colors cursor-pointer"
                  >
                    {submitting === approval.approvalId ? "Verifying..." : "APPROVE"}
                  </button>
                  <button
                    onClick={() => handleReject(approval.approvalId)}
                    disabled={submitting === approval.approvalId}
                    className="px-3 py-1.5 bg-zinc-800 hover:bg-red-950 hover:text-red-300 text-zinc-400 rounded font-semibold text-xs transition-colors border border-zinc-700 cursor-pointer"
                  >
                    REJECT
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Plan Selector & Header */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-zinc-900/90 border border-zinc-800 rounded-xl p-4">
        <div>
          <div className="text-xs text-zinc-400 uppercase font-semibold">Active Operational Plan</div>
          <div className="flex items-center gap-3 mt-1">
            <h2 className="text-lg font-bold text-zinc-100">
              {activePlan?.title || "No Active Plan"}
            </h2>
            {activePlan && (
              <span className="text-xs font-mono px-2 py-0.5 bg-zinc-800 text-zinc-300 rounded border border-zinc-700">
                {activePlan.id}
              </span>
            )}
          </div>
          {activePlan && (
            <p className="text-xs text-zinc-400 mt-0.5">{activePlan.objective}</p>
          )}
        </div>

        <div className="flex items-center gap-2">
          {plans.length > 1 && (
            <select
              value={selectedPlanId}
              onChange={(e) => setSelectedPlanId(e.target.value)}
              className="bg-zinc-950 border border-zinc-700 text-zinc-200 text-xs px-3 py-1.5 rounded-lg focus:outline-none"
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.status})
                </option>
              ))}
            </select>
          )}
          {activePlan && (
            <button
              onClick={() => onReplayPlan(activePlan.id)}
              className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium rounded-lg border border-zinc-700 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Re-evaluate DAG
            </button>
          )}
        </div>
      </div>

      {/* 3. Interactive DAG Visualizer & Inline Inspection Pane */}
      {activePlan && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Interactive DAG Nodes */}
          <div className="lg:col-span-7 bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
                <Terminal className="w-4 h-4 text-indigo-400" />
                Directed Acyclic Graph (DAG) Execution Nodes
              </h3>
              <span className="text-xs text-zinc-500 font-mono">
                {activePlan.nodes.length} nodes
              </span>
            </div>

            <div className="space-y-3">
              {activePlan.nodes.map((node, index) => {
                const isSelected = activeNode?.id === node.id;
                return (
                  <div
                    key={node.id}
                    onClick={() => setSelectedNodeId(node.id)}
                    className={`p-3.5 rounded-lg border transition-all cursor-pointer ${
                      isSelected
                        ? "bg-zinc-800/90 border-indigo-500 shadow-md ring-1 ring-indigo-500/50"
                        : "bg-zinc-950/60 border-zinc-800/80 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 bg-zinc-800 text-zinc-400 rounded">
                          Node {index + 1}
                        </span>
                        <h4 className="text-sm font-bold text-zinc-100">{node.title}</h4>
                      </div>
                      {getNodeStatusBadge(node.status)}
                    </div>

                    <p className="text-xs text-zinc-400 mb-2">{node.description}</p>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500 font-mono">
                      <span>Tool: <strong className="text-zinc-300">{node.tool}</strong></span>
                      {node.dependencies.length > 0 && (
                        <span>Deps: {node.dependencies.join(", ")}</span>
                      )}
                      {node.isSensitive && (
                        <span className="text-amber-400 font-semibold">[HITL Intercepted]</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Column: Inline Inspection Pane */}
          <div className="lg:col-span-5 bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 shadow-sm space-y-4">
            <div className="border-b border-zinc-800 pb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-zinc-200 flex items-center gap-2">
                <Code2 className="w-4 h-4 text-emerald-400" />
                Inline Node Inspection
              </h3>
              {activeNode && (
                <span className="text-xs font-mono text-zinc-500">{activeNode.id}</span>
              )}
            </div>

            {activeNode ? (
              <div className="space-y-4 text-xs">
                {/* 1. Reasoning Trace (Z_t) */}
                <div>
                  <div className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1">
                    Model Reasoning Trace (Z_t prior to actuation)
                  </div>
                  <div className="p-2.5 bg-zinc-950 border border-zinc-800 rounded-md text-zinc-300 font-mono leading-relaxed">
                    {activeNode.modelReasoningTrace || "Autonomous rule-based deterministic selection."}
                  </div>
                </div>

                {/* 2. Parameters */}
                <div>
                  <div className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1">
                    Tool Call Parameters
                  </div>
                  <pre className="p-2.5 bg-zinc-950 border border-zinc-800 rounded-md text-zinc-300 font-mono overflow-x-auto text-[11px]">
                    {JSON.stringify(activeNode.args, null, 2)}
                  </pre>
                </div>

                {/* 3. Pre-Condition Checks */}
                <div>
                  <div className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-1">
                    Pre-Condition Gates
                  </div>
                  <div className="space-y-1">
                    {activeNode.preConditions.map((cond, i) => (
                      <div key={i} className="flex items-center gap-2 text-zinc-400">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>{cond}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 4. Output / Evidence */}
                {activeNode.output && (
                  <div>
                    <div className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider mb-1">
                      Execution Output
                    </div>
                    <pre className="p-2.5 bg-emerald-950/20 border border-emerald-800/40 rounded-md text-emerald-300 font-mono overflow-x-auto text-[11px]">
                      {typeof activeNode.output === "string"
                        ? activeNode.output
                        : JSON.stringify(activeNode.output, null, 2)}
                    </pre>
                  </div>
                )}

                {activeNode.error && (
                  <div>
                    <div className="text-[11px] font-semibold text-red-400 uppercase tracking-wider mb-1">
                      Execution Error
                    </div>
                    <div className="p-2.5 bg-red-950/40 border border-red-800 text-red-300 font-mono rounded-md">
                      {activeNode.error}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-center py-12 text-zinc-500">
                Select a DAG node to inspect parameters and reasoning traces.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
