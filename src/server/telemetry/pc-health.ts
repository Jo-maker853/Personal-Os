import os from "node:os";
import si from "systeminformation";

export interface PcHealthMetrics {
  cpuUsagePercent: number;
  ramConsumedGb: number;
  ramTotalGb: number;
  ramUsagePercent: number;
  diskFreeGb: number;
  diskTotalGb: number;
  diskUsagePercent: number;
  uptimeHours: number;
  platform: string;
  hostname: string;
  source: "systeminformation" | "node_os_fallback";
  timestamp: string;
}

const DEFAULT_TIMEOUT_MS = 3500;

function calculateNodeOsCpuUsage(): Promise<number> {
  return new Promise((resolve) => {
    const cpus1 = os.cpus();
    setTimeout(() => {
      const cpus2 = os.cpus();
      let idleDiff = 0;
      let totalDiff = 0;

      for (let i = 0; i < cpus1.length; i++) {
        const c1 = cpus1[i];
        const c2 = cpus2[i];
        if (!c1 || !c2) continue;

        const idle1 = c1.times.idle;
        const idle2 = c2.times.idle;
        const total1 = Object.values(c1.times).reduce((acc, t) => acc + t, 0);
        const total2 = Object.values(c2.times).reduce((acc, t) => acc + t, 0);

        idleDiff += idle2 - idle1;
        totalDiff += total2 - total1;
      }

      if (totalDiff <= 0) {
        resolve(15); // Sensible baseline fallback
        return;
      }
      const usage = Math.round((1 - idleDiff / totalDiff) * 100);
      resolve(Math.max(0, Math.min(100, usage)));
    }, 150);
  });
}

/**
 * Collects system health telemetry within a bounded timeout.
 * Employs systeminformation for detailed hardware counters, falling back
 * to Node.js native os API if hardware calls block or fail.
 */
export async function collectPcHealth(
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<PcHealthMetrics> {
  const timestamp = new Date().toISOString();
  const hostname = os.hostname();
  const platform = os.platform();
  const uptimeHours = Math.round((os.uptime() / 3600) * 10) / 10;

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const ramTotalGb = Math.round((totalMem / (1024 * 1024 * 1024)) * 10) / 10;
  const ramConsumedGb =
    Math.round(((totalMem - freeMem) / (1024 * 1024 * 1024)) * 10) / 10;
  const ramUsagePercent =
    ramTotalGb > 0 ? Math.round((ramConsumedGb / ramTotalGb) * 100) : 50;

  // Timeout-bounded execution wrapper
  const timeoutPromise = new Promise<null>((resolve) =>
    setTimeout(() => resolve(null), timeoutMs),
  );

  const siGatherer = async (): Promise<PcHealthMetrics | null> => {
    try {
      const [load, mem, fsSize] = await Promise.all([
        si.currentLoad(),
        si.mem(),
        si.fsSize(),
      ]);

      const cpuUsagePercent = Math.round(load.currentLoad || 0);
      const consumedMem = (mem.active || (mem.total - mem.available)) || (totalMem - freeMem);
      const siRamConsumed = Math.round((consumedMem / (1024 * 1024 * 1024)) * 10) / 10;
      const siRamTotal = Math.round((mem.total / (1024 * 1024 * 1024)) * 10) / 10;
      const siRamPercent =
        siRamTotal > 0 ? Math.round((siRamConsumed / siRamTotal) * 100) : ramUsagePercent;

      // Primary disk volume
      const primaryFs =
        fsSize.find((fs) => fs.mount === "/" || fs.mount === "C:" || fs.mount === "c:") ||
        fsSize[0];

      const diskFreeGb = primaryFs
        ? Math.round((primaryFs.available / (1024 * 1024 * 1024)) * 10) / 10
        : 50;
      const diskTotalGb = primaryFs
        ? Math.round((primaryFs.size / (1024 * 1024 * 1024)) * 10) / 10
        : 256;
      const diskUsagePercent =
        primaryFs && primaryFs.use ? Math.round(primaryFs.use) : 60;

      return {
        cpuUsagePercent: Math.max(0, Math.min(100, cpuUsagePercent)),
        ramConsumedGb: siRamConsumed,
        ramTotalGb: siRamTotal,
        ramUsagePercent: siRamPercent,
        diskFreeGb,
        diskTotalGb,
        diskUsagePercent,
        uptimeHours,
        platform,
        hostname,
        source: "systeminformation",
        timestamp,
      };
    } catch {
      return null;
    }
  };

  const result = await Promise.race([siGatherer(), timeoutPromise]);
  if (result) {
    return result;
  }

  // Graceful fallback to Node os metrics
  const fallbackCpu = await calculateNodeOsCpuUsage();
  return {
    cpuUsagePercent: fallbackCpu,
    ramConsumedGb,
    ramTotalGb,
    ramUsagePercent,
    diskFreeGb: 50,
    diskTotalGb: 256,
    diskUsagePercent: 60,
    uptimeHours,
    platform,
    hostname,
    source: "node_os_fallback",
    timestamp,
  };
}
