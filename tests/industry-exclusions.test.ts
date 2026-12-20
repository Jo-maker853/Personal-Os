import assert from "node:assert/strict";
import test from "node:test";
import { defaultIndustryPreferences, normalizeIndustryPreferences, selectIndustryStories } from "../lib/industry-preferences";
import type { LiveStory } from "../lib/types";

test("exclusions take precedence over boosted interests without altering the saved feed", () => {
  const stories: LiveStory[] = [
    { id: "a", title: "AI Sponsored event", summary: "news", source: "Lab", publishedAt: "2026-09-23", url: "https://example.com/a" },
    { id: "b", title: "AI research", summary: "research", source: "Lab", publishedAt: "2026-09-23", url: "https://example.com/b" },
  ];
  const preferences = { ...defaultIndustryPreferences, interests: "ai", exclusions: " SPONSORED, giveaway " };
  assert.deepEqual(selectIndustryStories(stories, preferences, "AI").map(s => s.item.id), ["b"]);
  assert.equal(stories.length, 2);
  assert.equal(selectIndustryStories(stories, { ...preferences, exclusions: "" }, "").length, 2);
  assert.equal(normalizeIndustryPreferences({ exclusions: 7 }).exclusions, "");
  assert.equal(normalizeIndustryPreferences({ exclusions: "x".repeat(900) }).exclusions.length, 500);
});
