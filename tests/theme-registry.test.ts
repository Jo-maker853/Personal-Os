import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_THEME_ID,
  isThemeId,
  normalizeThemeId,
  THEMES,
  THEME_STORAGE_KEY,
} from "../lib/theme-registry";

test("theme registry exposes at least five themes", () => {
  assert.ok(THEMES.length >= 5, `expected >= 5 themes, got ${THEMES.length}`);
});

test("theme ids are unique and stable kebab-case", () => {
  const ids = THEMES.map((theme) => theme.id);
  assert.equal(new Set(ids).size, ids.length, "theme ids must be unique");
  for (const id of ids) {
    assert.match(id, /^[a-z][a-z0-9-]*$/, `theme id "${id}" is not kebab-case`);
  }
});

test("every theme has a name, description and swatch", () => {
  for (const theme of THEMES) {
    assert.equal(typeof theme.name, "string");
    assert.ok(theme.name.length > 0, `theme ${theme.id} needs a name`);
    assert.equal(typeof theme.description, "string");
    assert.ok(theme.description.length > 0, `theme ${theme.id} needs a description`);
    assert.equal(typeof theme.swatch, "string");
    assert.ok(theme.swatch.length > 0, `theme ${theme.id} needs a swatch`);
    assert.ok(
      theme.swatch.startsWith("linear-gradient(") || theme.swatch.startsWith("#"),
      `theme ${theme.id} swatch is not a CSS background value`,
    );
    assert.ok(["dark", "light"].includes(theme.mode), `theme ${theme.id} needs a valid mode`);
  }
});

test("registry includes the default theme and the suggested set", () => {
  const ids = new Set(THEMES.map((theme) => theme.id));
  assert.equal(DEFAULT_THEME_ID, "obsidian");
  for (const expected of ["obsidian", "aurora", "nebula", "cyber", "nord", "paper"] as const) {
    assert.ok(ids.has(expected), `registry is missing theme "${expected}"`);
  }
});

test("storage key is the documented one", () => {
  assert.equal(THEME_STORAGE_KEY, "agentic-theme");
});

test("normalizeThemeId falls back to obsidian for junk input", () => {
  assert.equal(normalizeThemeId("obsidian"), "obsidian");
  assert.equal(normalizeThemeId("paper"), "paper");
  for (const junk of [null, undefined, 42, {}, [], true, "", "OBSIDIAN", "dark-mode", "totally-unknown", "obsidian "]) {
    assert.equal(normalizeThemeId(junk), "obsidian", `junk ${String(junk)} must fall back to obsidian`);
  }
});

test("isThemeId accepts only exact registry ids", () => {
  assert.equal(isThemeId("nord"), true);
  assert.equal(isThemeId("Nord"), false);
  assert.equal(isThemeId("nope"), false);
  assert.equal(isThemeId(null), false);
});
