"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  FileCheck2,
  FileCode,
  FileText,
  Hash,
  Image,
  Link,
  Lock,
  Network,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";
import { EvidenceArtifact, AuditLogEntry } from "@/lib/operations/types";

interface EvidenceViewProps {
  artifacts: EvidenceArtifact[];
  auditLog: AuditLogEntry[];
  chainVerification: { valid: boolean; brokenAtIndex?: number; totalChecked: number };
}

export function EvidenceView({ artifacts, auditLog, chainVerification }: EvidenceViewProps) {
  const [selectedArtifactId, setSelectedArtifactId] = useState<string>(artifacts[0]?.id || "");
  const selectedArtifact = artifacts.find((a) => a.id === selectedArtifactId) || artifacts[0];

  const getArtifactIcon = (type: EvidenceArtifact["type"]) => {
    switch (type) {
      case "DOM_SNAPSHOT":
        return <FileCode className="w-4 h-4 text-indigo-400" />;
      case "OS_VIEWPORT_SCREENSHOT":
        return <Image className="w-4 h-4 text-emerald-400" />;
      case "NETWORK_TRACE":
        return <Network className="w-4 h-4 text-amber-400" />;
      case "OUTPUT_FILE":
        return <FileText className="w-4 h-4 text-blue-400" />;
      default:
        return <Terminal className="w-4 h-4 text-zinc-400" />;
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Tamper-Evident Hash Chain Status Banner */}
      <div
        className={`rounded-xl p-4 border shadow-sm flex items-center justify-between ${
          chainVerification.valid
            ? "bg-emerald-950/40 border-emerald-800/80 text-emerald-200"
            : "bg-red-950/80 border-red-700 text-red-100"
        }`}
      >
        <div className="flex items-center gap-3">
          <div
            className={`p-2 rounded-lg border ${
              chainVerification.valid
                ? "bg-emerald-900/60 border-emerald-700 text-emerald-400"
                : "bg-red-900 border-red-500 text-white animate-pulse"
            }`}
          >
            {chainVerification.valid ? (
              <ShieldCheck className="w-5 h-5" />
            ) : (
              <XCircle className="w-5 h-5" />
            )}
          </div>
          <div>
            <h4 className="text-sm font-bold">
              {chainVerification.valid
                ? "Append-Only Audit Chain Integrity: Cryptographically Verified"
                : `TAMPER ALERT: Broken Hash Chain at Index ${chainVerification.brokenAtIndex}`}
            </h4>
            <p className="text-xs text-zinc-400">
              {chainVerification.totalChecked} immutable blocks inspected via SHA-256 genesis-to-head validation.
            </p>
          </div>
        </div>

        <span className="text-xs font-mono px-2.5 py-1 bg-zinc-950/80 rounded border border-zinc-800 text-zinc-300">
          Genesis-Linked Chain
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* 2. Step-Level Verifiable Proof Bundles (DOM / Screenshot / Output) */}
        <div className="lg:col-span-6 bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 shadow-sm space-y-4">
          <div className="border-b border-zinc-800 pb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-indigo-400" />
              Step-Level Proof Artifacts ({artifacts.length})
            </h3>
            <span className="text-xs text-zinc-500 font-mono">Perceptual &amp; SHA-256 Proof</span>
          </div>

          <div className="space-y-2">
            {artifacts.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500">No proof artifacts stored yet.</div>
            ) : (
              artifacts.map((art) => {
                const isSelected = selectedArtifact?.id === art.id;
                return (
                  <div
                    key={art.id}
                    onClick={() => setSelectedArtifactId(art.id)}
                    className={`p-3 rounded-lg border transition-all cursor-pointer ${
                      isSelected
                        ? "bg-zinc-800 border-indigo-500 shadow-sm"
                        : "bg-zinc-950/60 border-zinc-800 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <div className="flex items-center gap-2">
                        {getArtifactIcon(art.type)}
                        <h4 className="text-xs font-bold text-zinc-200">{art.filename}</h4>
                      </div>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 bg-zinc-900 border border-zinc-800 rounded text-zinc-400">
                        {art.type}
                      </span>
                    </div>

                    <div className="text-[10px] text-zinc-500 font-mono flex items-center justify-between pt-1">
                      <span className="truncate max-w-[200px]">SHA: {art.sha256Hash}</span>
                      {art.perceptualHash && (
                        <span>pHash: {art.perceptualHash}</span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {selectedArtifact && (
            <div className="pt-3 border-t border-zinc-800 space-y-2">
              <div className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
                Artifact Viewer: {selectedArtifact.filename}
              </div>
              <pre className="p-3 bg-zinc-950 border border-zinc-800 rounded-lg text-zinc-300 font-mono text-[11px] overflow-x-auto max-h-60">
                {selectedArtifact.content}
              </pre>
            </div>
          )}
        </div>

        {/* 3. Tamper-Evident Append-Only Audit Log */}
        <div className="lg:col-span-6 bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 shadow-sm space-y-4">
          <div className="border-b border-zinc-800 pb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold text-zinc-100 flex items-center gap-2">
              <Hash className="w-4 h-4 text-emerald-400" />
              Append-Only Audit Log ({auditLog.length})
            </h3>
            <span className="text-xs text-zinc-500 font-mono">Hash-Chained</span>
          </div>

          <div className="space-y-2 max-h-[500px] overflow-y-auto pr-1">
            {auditLog.map((log) => (
              <div
                key={log.id}
                className="p-3 bg-zinc-950/80 border border-zinc-800 rounded-lg text-xs space-y-1 hover:border-zinc-700 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-emerald-400 text-[11px]">
                    {log.eventType}
                  </span>
                  <span className="text-[10px] text-zinc-500 font-mono">
                    {new Date(log.timestamp).toLocaleTimeString()}
                  </span>
                </div>

                <p className="text-[11px] text-zinc-300 font-mono truncate">
                  Details: {JSON.stringify(log.details)}
                </p>

                <div className="flex items-center justify-between text-[9px] text-zinc-500 font-mono pt-1 border-t border-zinc-900">
                  <span className="truncate max-w-[150px]">Prev: {log.prevHash.slice(0, 16)}...</span>
                  <span className="truncate max-w-[150px] text-zinc-400">Hash: {log.hash.slice(0, 16)}...</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
