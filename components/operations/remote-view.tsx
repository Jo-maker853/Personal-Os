"use client";

import React, { useState } from "react";
import {
  Cable,
  CheckCircle2,
  HardDrive,
  KeyRound,
  Laptop,
  Radio,
  RefreshCw,
  Shield,
  Smartphone,
  Wifi,
  XCircle,
} from "lucide-react";
import { DeviceSession, DeviceLeaseScope } from "@/lib/operations/types";

interface RemoteViewProps {
  devices: DeviceSession[];
  onUpdateLease: (deviceId: string, leaseScope: DeviceLeaseScope, revoked?: boolean) => Promise<void>;
}

export function RemoteView({ devices, onUpdateLease }: RemoteViewProps) {
  const [submittingId, setSubmittingId] = useState<string | null>(null);

  const getPlatformIcon = (platform: string, channel: string) => {
    if (channel === "MOBILE_WEB" || platform.toLowerCase().includes("ios") || platform.toLowerCase().includes("android")) {
      return <Smartphone className="w-5 h-5 text-indigo-400" />;
    }
    if (channel === "WHATSAPP") {
      return <Radio className="w-5 h-5 text-emerald-400" />;
    }
    return <Laptop className="w-5 h-5 text-blue-400" />;
  };

  const handleScopeChange = async (deviceId: string, newScope: DeviceLeaseScope) => {
    setSubmittingId(deviceId);
    try {
      await onUpdateLease(deviceId, newScope, false);
    } finally {
      setSubmittingId(null);
    }
  };

  const handleRevoke = async (deviceId: string) => {
    setSubmittingId(deviceId);
    try {
      await onUpdateLease(deviceId, "READ_ONLY", true);
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="bg-zinc-900/90 border border-zinc-800 rounded-xl p-5 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-zinc-100 flex items-center gap-2">
            <Cable className="w-5 h-5 text-indigo-400" />
            Device Mesh &amp; Gateway Governance
          </h2>
          <p className="text-xs text-zinc-400 mt-0.5">
            Cryptographic device pairing sessions, active WebSocket reverse tunnels, and hardware permission leases.
          </p>
        </div>

        <span className="text-xs font-mono px-3 py-1 bg-zinc-950 border border-zinc-800 text-zinc-300 rounded-lg">
          {devices.filter((d) => d.status === "ACTIVE").length} Active Mesh Nodes
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {devices.map((device) => {
          const isRevoked = device.status === "REVOKED";
          return (
            <div
              key={device.id}
              className={`bg-zinc-900/90 border rounded-xl p-5 flex flex-col justify-between space-y-4 transition-colors ${
                isRevoked ? "border-red-900/50 bg-red-950/10 opacity-70" : "border-zinc-800 hover:border-zinc-700"
              }`}
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 bg-zinc-950 border border-zinc-800 rounded-lg">
                      {getPlatformIcon(device.platform, device.originChannel)}
                    </div>
                    <div>
                      <h4 className="text-sm font-bold text-zinc-100">{device.deviceName}</h4>
                      <div className="text-[11px] text-zinc-400 font-mono">{device.platform}</div>
                    </div>
                  </div>

                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold uppercase ${
                      isRevoked
                        ? "bg-red-950 text-red-400 border border-red-800"
                        : "bg-emerald-950 text-emerald-400 border border-emerald-800"
                    }`}
                  >
                    {device.status}
                  </span>
                </div>

                <div className="space-y-2 pt-2 text-xs border-t border-zinc-800/80">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono">
                    <span>Channel: <strong className="text-zinc-300">{device.originChannel}</strong></span>
                    <span className="flex items-center gap-1">
                      <Wifi className={`w-3 h-3 ${device.reverseTunnelActive ? "text-emerald-400" : "text-zinc-500"}`} />
                      Tunnel: {device.reverseTunnelActive ? "ONLINE" : "OFFLINE"}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono">
                    <span>Last Seen:</span>
                    <span className="text-zinc-300">{new Date(device.lastSeenAt).toLocaleTimeString()}</span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-zinc-800 space-y-2">
                <label className="text-[10px] text-zinc-500 uppercase font-semibold block">
                  Scoped Capability Lease
                </label>
                <div className="flex items-center gap-2">
                  <select
                    value={device.leaseScope}
                    disabled={isRevoked || submittingId === device.id}
                    onChange={(e) => handleScopeChange(device.id, e.target.value as DeviceLeaseScope)}
                    className="flex-1 px-2.5 py-1.5 bg-zinc-950 border border-zinc-700 text-zinc-200 text-xs rounded-lg focus:outline-none disabled:opacity-50"
                  >
                    <option value="READ_ONLY">READ_ONLY (Passive Telemetry)</option>
                    <option value="ROUTINE_ONLY">ROUTINE_ONLY (Daily Brief / Triage)</option>
                    <option value="COMPUTER_CONTROL">COMPUTER_CONTROL (GUI &amp; Desktop)</option>
                    <option value="ADMIN">ADMIN (Full Governance)</option>
                  </select>

                  {!isRevoked ? (
                    <button
                      onClick={() => handleRevoke(device.id)}
                      disabled={submittingId === device.id}
                      title="Revoke Device Access"
                      className="p-1.5 bg-zinc-800 hover:bg-red-950 hover:text-red-300 text-zinc-400 border border-zinc-700 rounded-lg transition-colors cursor-pointer"
                    >
                      <XCircle className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      onClick={() => handleScopeChange(device.id, "READ_ONLY")}
                      disabled={submittingId === device.id}
                      title="Re-authorize Device"
                      className="p-1.5 bg-emerald-950 text-emerald-300 border border-emerald-800 rounded-lg transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
