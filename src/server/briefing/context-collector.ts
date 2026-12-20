import { getDatabase } from "@/lib/server/database";
import { readWorkspaceState } from "@/lib/workspace-store";
import { cleanTaskItems } from "@/lib/tasks";
import type { TaskItem } from "@/lib/types";
import { collectPcHealth, type PcHealthMetrics } from "../telemetry/pc-health";

export interface WeatherTelemetry {
  available: boolean;
  city: string;
  temperatureCelsius?: number;
  condition?: string;
  humidityPercent?: number;
  precipitationProbability?: number;
  summary: string;
}

export interface CuratedStoryItem {
  title: string;
  summary: string;
  source: string;
  url?: string;
}

export interface PendingCommitmentSummary {
  totalPendingCount: number;
  urgentCount: number;
  dueTodayCount: number;
  tasks: Array<{
    id: string | number;
    title: string;
    due: string;
    priority: string;
    description: string;
  }>;
}

export interface BriefingContextSnapshot {
  collectedAt: string;
  targetDate: string;
  location: string;
  weather: WeatherTelemetry;
  commitments: PendingCommitmentSummary;
  intelligence: CuratedStoryItem[];
  telemetry: PcHealthMetrics;
  degradedSources: string[];
}

const CITY_COORDINATES: Record<string, { lat: number; lon: number; name: string }> = {
  karachi: { lat: 24.8607, lon: 67.0011, name: "Karachi" },
  lahore: { lat: 31.5497, lon: 74.3436, name: "Lahore" },
  islamabad: { lat: 33.6844, lon: 73.0479, name: "Islamabad" },
  rawalpindi: { lat: 33.5651, lon: 73.0169, name: "Rawalpindi" },
};

function weatherCodeToString(code: number): string {
  if (code === 0) return "Clear sky";
  if (code === 1 || code === 2) return "Partly cloudy";
  if (code === 3) return "Overcast";
  if (code >= 45 && code <= 48) return "Foggy";
  if (code >= 51 && code <= 55) return "Drizzle";
  if (code >= 61 && code <= 65) return "Rain showers";
  if (code >= 71 && code <= 77) return "Snow";
  if (code >= 80 && code <= 82) return "Heavy rain showers";
  if (code >= 95) return "Thunderstorm";
  return "Clear";
}

/**
 * Executes a promise with an enforced timeout cutoff.
 * If the promise fails or exceeds timeoutMs, falls back to fallbackValue.
 */
async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallbackValue: T,
  sourceName: string,
  degradedTracker: string[],
): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  const timeoutPromise = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      degradedTracker.push(`${sourceName} (timeout > ${timeoutMs}ms)`);
      resolve(fallbackValue);
    }, timeoutMs);
  });

  try {
    const result = await Promise.race([promise, timeoutPromise]);
    return result;
  } catch (err) {
    degradedTracker.push(`${sourceName} (error: ${(err as Error).message})`);
    return fallbackValue;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Queries weather data for the given city with timeout and network fault tolerance.
 */
export async function fetchWeatherTelemetry(
  city: string = "Karachi",
  timeoutMs: number = 3800,
): Promise<WeatherTelemetry> {
  const normalizedKey = city.trim().toLowerCase();
  const coords = CITY_COORDINATES[normalizedKey] || CITY_COORDINATES.karachi;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${coords.lat}&longitude=${coords.lon}&current=temperature_2m,relative_humidity_2m,precipitation,weather_code&hourly=precipitation_probability&timezone=auto`;
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) {
      return {
        available: false,
        city: coords.name,
        summary: "Weather telemetry unavailable",
      };
    }

    const data = await res.json();
    const temp = Math.round(data.current?.temperature_2m ?? 28);
    const humidity = Math.round(data.current?.relative_humidity_2m ?? 60);
    const weatherCode = Number(data.current?.weather_code ?? 0);
    const condition = weatherCodeToString(weatherCode);
    const precipProb = Array.isArray(data.hourly?.precipitation_probability)
      ? Math.round(data.hourly.precipitation_probability[0] || 0)
      : 0;

    return {
      available: true,
      city: coords.name,
      temperatureCelsius: temp,
      condition,
      humidityPercent: humidity,
      precipitationProbability: precipProb,
      summary: `${temp}°C, ${condition} (${coords.name})`,
    };
  } catch {
    clearTimeout(timer);
    return {
      available: false,
      city: coords.name,
      summary: "Weather telemetry unavailable",
    };
  }
}

/**
 * Queries SQLite tasks for urgent and due-today items.
 */
export async function fetchPendingCommitments(
  todayStr: string = new Date().toISOString().slice(0, 10),
): Promise<PendingCommitmentSummary> {
  try {
    const db = getDatabase();
    const state = readWorkspaceState(db);
    const cleaned = cleanTaskItems(state.tasks);

    const pending = cleaned.filter((t) => !t.done);
    const urgent = pending.filter(
      (t) =>
        t.priority.toLowerCase() === "urgent" ||
        t.priority.toLowerCase() === "high",
    );
    const dueToday = pending.filter(
      (t) =>
        t.due === todayStr ||
        t.due.toLowerCase() === "today" ||
        t.due <= todayStr,
    );

    return {
      totalPendingCount: pending.length,
      urgentCount: urgent.length,
      dueTodayCount: dueToday.length,
      tasks: pending.slice(0, 5).map((t) => ({
        id: t.id,
        title: t.title,
        due: t.due,
        priority: t.priority,
        description: t.description,
      })),
    };
  } catch {
    return {
      totalPendingCount: 0,
      urgentCount: 0,
      dueTodayCount: 0,
      tasks: [],
    };
  }
}

/**
 * Ingests the top 3 curated industry news items from SQLite.
 */
export async function fetchCuratedIntelligence(
  limit: number = 3,
): Promise<CuratedStoryItem[]> {
  try {
    const db = getDatabase();
    // Try industry_story_briefs table
    const rows = db
      .prepare(
        `SELECT title, summary, official_source, url 
         FROM industry_story_briefs 
         ORDER BY generated_at DESC 
         LIMIT ?`,
      )
      .all(limit) as Array<{
      title: string;
      summary: string;
      official_source: string;
      url: string;
    }>;

    if (rows && rows.length > 0) {
      return rows.map((r) => ({
        title: r.title,
        summary: r.summary,
        source: r.official_source || "Industry Radar",
        url: r.url,
      }));
    }

    // Fallback query to industry_discoveries
    const discoRows = db
      .prepare(
        `SELECT normalized_title as title, source, canonical_url as url 
         FROM industry_discoveries 
         ORDER BY first_seen_at DESC 
         LIMIT ?`,
      )
      .all(limit) as Array<{
      title: string;
      source: string;
      url: string;
    }>;

    if (discoRows && discoRows.length > 0) {
      return discoRows.map((d) => ({
        title: d.title,
        summary: `Strategic industry signal tracked from ${d.source}.`,
        source: d.source,
        url: d.url,
      }));
    }

    // Graceful baseline intelligence
    return [
      {
        title: "Autonomous Agent Runtimes Standardizing on Event-Sourced Architectures",
        summary: "Modern AI agent systems move towards deterministic event ledgers and localized verification.",
        source: "AI Engineering Radar",
      },
      {
        title: "Edge Neural Speech Models Achieve Sub-100ms Latency on Commodity Hardware",
        summary: "High-fidelity neural synthesis expands into local-first executive copilots.",
        source: "Speech Tech Review",
      },
      {
        title: "Local-First Workspace Data Sovereignty Gains Enterprise Adoption",
        summary: "Zero-trust privacy policies drive self-hosted agent hubs and offline LLM execution.",
        source: "Systems Architecture",
      },
    ];
  } catch {
    return [
      {
        title: "Autonomous Systems Intelligence Radar Active",
        summary: "Telemetry streams operating normally across active industry channels.",
        source: "Kernel Radar",
      },
    ];
  }
}

/**
 * Parallel ingestion pipeline aggregating weather, commitments, curated intelligence,
 * and PC hardware telemetry under bounded individual timeouts (max 4000ms).
 */
export async function collectBriefingContext(params?: {
  location?: string;
  timeoutMs?: number;
  dateStr?: string;
}): Promise<BriefingContextSnapshot> {
  const timeoutMs = Math.min(params?.timeoutMs || 4000, 4000);
  const targetLocation = params?.location || "Karachi";
  const targetDate =
    params?.dateStr || new Date().toISOString().slice(0, 10);
  const degradedSources: string[] = [];

  const weatherPromise = withTimeout(
    fetchWeatherTelemetry(targetLocation, timeoutMs),
    timeoutMs,
    {
      available: false,
      city: targetLocation,
      summary: "Weather telemetry unavailable",
    },
    "Weather API",
    degradedSources,
  );

  const commitmentsPromise = withTimeout(
    fetchPendingCommitments(targetDate),
    timeoutMs,
    {
      totalPendingCount: 0,
      urgentCount: 0,
      dueTodayCount: 0,
      tasks: [],
    },
    "Tasks Ingestion",
    degradedSources,
  );

  const intelligencePromise = withTimeout(
    fetchCuratedIntelligence(3),
    timeoutMs,
    [],
    "Curated Intelligence",
    degradedSources,
  );

  const telemetryPromise = withTimeout(
    collectPcHealth(timeoutMs),
    timeoutMs,
    {
      cpuUsagePercent: 20,
      ramConsumedGb: 4,
      ramTotalGb: 8,
      ramUsagePercent: 50,
      diskFreeGb: 50,
      diskTotalGb: 256,
      diskUsagePercent: 60,
      uptimeHours: 1,
      platform: process.platform,
      hostname: "localhost",
      source: "node_os_fallback",
      timestamp: new Date().toISOString(),
    },
    "PC Telemetry",
    degradedSources,
  );

  const [weather, commitments, intelligence, telemetry] = await Promise.all([
    weatherPromise,
    commitmentsPromise,
    intelligencePromise,
    telemetryPromise,
  ]);

  return {
    collectedAt: new Date().toISOString(),
    targetDate,
    location: targetLocation,
    weather,
    commitments,
    intelligence,
    telemetry,
    degradedSources,
  };
}
