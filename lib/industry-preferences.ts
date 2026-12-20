import type { LiveStory } from "@/lib/types";

export type IndustryPreferences = {
  topic: string;
  source: string;
  channel: "all" | "watched" | "topics";
  density: "comfortable" | "compact";
  interests: string;
  exclusions: string;
  hiddenSources: string[];
};

export const defaultIndustryPreferences: IndustryPreferences = {
  topic: "", source: "", channel: "all", density: "comfortable", interests: "", exclusions: "", hiddenSources: [],
};

export function normalizeIndustryPreferences(value: unknown): IndustryPreferences {
  const v = (value && typeof value === "object" ? value : {}) as Partial<IndustryPreferences>;
  return {
    topic: typeof v.topic === "string" ? v.topic.slice(0, 100) : "",
    source: typeof v.source === "string" ? v.source.slice(0, 200) : "",
    channel: v.channel === "watched" || v.channel === "topics" ? v.channel : "all",
    density: v.density === "compact" ? "compact" : "comfortable",
    interests: typeof v.interests === "string" ? v.interests.slice(0, 500) : "",
    exclusions: typeof v.exclusions === "string" ? v.exclusions.slice(0, 500) : "",
    hiddenSources: Array.isArray(v.hiddenSources) ? v.hiddenSources.filter((s): s is string => typeof s === "string").slice(0, 100) : [],
  };
}

function canonicalUrl(value: string) {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return "";
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    return url.toString().replace(/\/$/, "");
  } catch { return ""; }
}

export function selectIndustryStories(items: LiveStory[], preferences: IndustryPreferences, query: string) {
  const urls = new Set<string>();
  const titles = new Set<string>();
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const interests = preferences.interests.toLocaleLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  const exclusions = (preferences.exclusions || "").toLocaleLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  return items.filter(item => {
    const text = `${item.title} ${item.summary} ${item.source}`.toLocaleLowerCase();
    if (exclusions.some(term => text.includes(term))) return false;
    if (preferences.hiddenSources.includes(item.source)) return false;
    if (preferences.source && item.source !== preferences.source) return false;
    if (preferences.topic && !text.includes(preferences.topic.toLocaleLowerCase())) return false;
    if (preferences.channel === "topics" && item.kind !== "topic") return false;
    if (preferences.channel === "watched" && item.kind === "topic") return false;
    if (!terms.every(term => text.includes(term))) return false;
    const url = canonicalUrl(item.url);
    if (!url) return false;
    // Exact headline duplicates are collapsed only within a publication day.
    const title = `${item.title.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "")}:${item.publishedAt.slice(0, 10)}`;
    if (urls.has(url) || titles.has(title)) return false;
    urls.add(url); titles.add(title);
    return true;
  }).map(item => {
    const text = `${item.title} ${item.summary}`.toLocaleLowerCase();
    const matches = interests.filter(term => text.includes(term));
    return { item, matches, relevance: (item.importanceScore || 0) + Math.min(30, matches.length * 10) };
  });
}
