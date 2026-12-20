import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {};", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "data:text/javascript,export {};") return { format: "commonjs", source: "module.exports = {};", shortCircuit: true };
    return nextLoad(url, context);
  },
});

// --- Power guardrail -----------------------------------------------------------

test("long task handoff distinguishes execution from explanations and mission controls", async () => {
  const { isLongHaulRequest, matchDeepWorkControl } = await import("../lib/server/jarvis-brain");
  for (const objective of ["Start deep work on a report about AI", "While I'm away research AI and save a report", "I'm going outside, work on my software project", "Spend the next 2 hours researching AI"]) assert.equal(isLongHaulRequest(objective), true, objective);
  for (const question of ["What is a deep work mission?", "Explain deep work missions", "Do not start a deep work mission", "Pause my deep work mission", "Open Notepad"]) assert.equal(isLongHaulRequest(question), false, question);
  assert.deepEqual(matchDeepWorkControl("pause my deep work mission"), { action: "pause", missionId: undefined });
  assert.deepEqual(matchDeepWorkControl("cancel mission dwm_abcd_1234"), { action: "cancel", missionId: "dwm_abcd_1234" });
  assert.equal(matchDeepWorkControl("Explain how to cancel a mission"), null);
});

test("power guardrail refuses shutdown and restart requests", async () => {
  const { matchPowerGuardrail } = await import("../lib/server/jarvis-brain");
  for (const phrase of [
    "shut down my computer",
    "shutdown the pc",
    "restart the computer",
    "please restart my pc",
    "reboot the machine",
    "power off the laptop",
    "log off from windows",
    "factory reset this thing",
    "format the C: drive",
    "wipe the disk",
  ]) {
    assert.ok(matchPowerGuardrail(phrase), `should refuse: ${phrase}`);
  }
});

test("power guardrail allows normal requests and unrelated verbs", async () => {
  const { matchPowerGuardrail } = await import("../lib/server/jarvis-brain");
  for (const phrase of [
    "open youtube",
    "play some jazz",
    "restart spotify",
    "turn off the living room lights idea",
    "search the web for ai news",
    "set volume to 40",
    "lock my computer",
  ]) {
    assert.equal(matchPowerGuardrail(phrase), null, `should allow: ${phrase}`);
  }
});

// --- Web search matcher ---------------------------------------------------------

test("web search matcher catches generic and site-specific searches", async () => {
  const { matchWebSearch } = await import("../lib/server/jarvis-brain");
  assert.deepEqual(matchWebSearch("search for ai news"), { query: "ai news", label: "Searching the web" });
  assert.deepEqual(matchWebSearch("search the web for latest AI news"), { query: "latest AI news", label: "Searching the web" });
  assert.deepEqual(matchWebSearch("google quantum computing"), { query: "quantum computing", site: "google", label: "Searching Google" });
  const yt = matchWebSearch("search youtube for lofi beats");
  assert.equal(yt?.site, "youtube");
  assert.equal(yt?.query, "lofi beats");
  const onReddit = matchWebSearch("search ai news on reddit");
  assert.equal(onReddit?.site, "reddit");
  const wiki = matchWebSearch("wikipedia alan turing");
  assert.equal(wiki?.site, "wikipedia");
  assert.equal(wiki?.query, "alan turing");
});

test("web search matcher ignores local file and device intents", async () => {
  const { matchWebSearch } = await import("../lib/server/jarvis-brain");
  assert.equal(matchWebSearch("search for a file"), null);
  assert.equal(matchWebSearch("search for gptimage.png in my folders"), null);
  assert.equal(matchWebSearch("open youtube on my phone"), null);
  assert.equal(matchWebSearch("open google"), null);
});

// --- Search URL builder ----------------------------------------------------------

test("search URL builder maps sites and falls back to site-scoped Google", async () => {
  const { buildWebSearchUrl } = await import("../lib/server/jarvis-brain");
  assert.equal(buildWebSearchUrl("ai news", "google"), "https://www.google.com/search?q=ai%20news");
  assert.equal(
    buildWebSearchUrl("lofi beats", "youtube"),
    "https://www.youtube.com/results?search_query=lofi%20beats",
  );
  assert.equal(
    buildWebSearchUrl("gpu benchmark", "example.com"),
    "https://www.google.com/search?q=gpu%20benchmark+site:example.com",
  );
  assert.equal(buildWebSearchUrl("ai news"), "https://www.google.com/search?q=ai%20news");
});

// --- Device micro intents ----------------------------------------------------------

test("micro intents route browser, window and info commands", async () => {
  const { matchDeviceMicroIntent } = await import("../lib/server/jarvis-brain");
  assert.equal(matchDeviceMicroIntent("close the tab")?.kind, "hotkey");
  assert.deepEqual(matchDeviceMicroIntent("next tab"), { kind: "hotkey", hotkey: "ctrl+tab", reply: "Switched to the next tab.", label: "Switching to the next tab" });
  assert.equal(matchDeviceMicroIntent("previous tab")?.kind, "hotkey");
  assert.equal((matchDeviceMicroIntent("zoom in") as { hotkey: string }).hotkey, "ctrl+plus");
  assert.equal((matchDeviceMicroIntent("go back") as { hotkey: string }).hotkey, "alt+left");
  assert.equal((matchDeviceMicroIntent("refresh the page") as { hotkey: string }).hotkey, "f5");
  assert.equal(matchDeviceMicroIntent("minimize all windows")?.kind, "show_desktop");
  assert.equal(matchDeviceMicroIntent("show the desktop")?.kind, "show_desktop");
  assert.equal(matchDeviceMicroIntent("minimize this window")?.kind, "window");
  assert.equal(matchDeviceMicroIntent("lock my computer")?.kind, "lock");
  assert.equal(matchDeviceMicroIntent("what time is it")?.kind, "time");
  assert.equal(matchDeviceMicroIntent("battery status")?.kind, "battery");

  const scroll = matchDeviceMicroIntent("scroll down 5");
  assert.deepEqual(scroll, { kind: "scroll", direction: "down", amount: 5 });
});

test("micro intents do not swallow ordinary chat", async () => {
  const { matchDeviceMicroIntent } = await import("../lib/server/jarvis-brain");
  assert.equal(matchDeviceMicroIntent("what is the meaning of life"), null);
  assert.equal(matchDeviceMicroIntent("tell me a joke"), null);
});

// --- Compound splitting -------------------------------------------------------------

test("compound commands split into imperative segments", async () => {
  const { splitIntoCommands } = await import("../lib/server/jarvis-agent");
  assert.deepEqual(splitIntoCommands("open Google and search AI news"), ["open Google", "search AI news"]);
  assert.deepEqual(splitIntoCommands("open notepad then type hello"), ["open notepad", "type hello"]);
  assert.deepEqual(splitIntoCommands("open youtube, search for Lo-fi and take a screenshot"), [
    "open youtube",
    "search for Lo-fi",
    "take a screenshot",
  ]);
});

test("non-imperative sentences stay whole", async () => {
  const { splitIntoCommands } = await import("../lib/server/jarvis-agent");
  assert.deepEqual(splitIntoCommands("what is the time and date"), ["what is the time and date"]);
  assert.deepEqual(splitIntoCommands("play Bohemian Rhapsody and pray"), ["play Bohemian Rhapsody and pray"]);
});

// --- Script power-action guard --------------------------------------------------------

test("script executor guard catches shutdown code but not normal scripts", async () => {
  const { containsPowerAction } = await import("../lib/server/jarvis-brain");
  assert.ok(containsPowerAction('os.system("shutdown /s /t 0")'));
  assert.ok(containsPowerAction("subprocess.run(['shutdown.exe', '/r'])"));
  assert.ok(containsPowerAction("Stop-Computer -Force"));
  assert.equal(containsPowerAction("print('hello world')"), null);
  assert.equal(containsPowerAction("import os; os.getcwd()"), null);
});

// --- Modes ------------------------------------------------------------------------------

test("all six capability modes are defined with prompts and chips", async () => {
  const { JARVIS_MODES, isJarvisVoiceMode } = await import("../lib/server/jarvis-brain");
  assert.equal(Object.keys(JARVIS_MODES).length, 6);
  for (const mode of Object.values(JARVIS_MODES)) {
    assert.ok(mode.label.length > 0);
    assert.ok(mode.prompt.includes("MODE"));
    assert.ok(mode.chips.length >= 4);
    assert.ok(mode.maxSteps >= 4 && mode.maxSteps <= 12);
  }
  assert.ok(isJarvisVoiceMode("deep_work"));
  assert.ok(!isJarvisVoiceMode("hyper_sleep"));
});

// --- Request analysis ---------------------------------------------------------------------

test("analyzeRequest produces a plan for compound commands", async () => {
  const { analyzeRequest } = await import("../lib/server/jarvis-brain");
  const analysis = analyzeRequest("open Google and search AI news");
  assert.equal(analysis.plan.length, 2);
  assert.ok(analysis.intent.length > 0);

  const research = analyzeRequest("research recent papers on multi-agent systems");
  assert.equal(research.domain, "research");
});

// --- Typing intent (compound chain completion) -----------------------------------------

test("matchTypeIntent extracts literal typing text", async () => {
  const { matchTypeIntent } = await import("../lib/server/jarvis-brain");
  assert.deepEqual(matchTypeIntent("type hi"), { text: "hi" });
  assert.deepEqual(matchTypeIntent('type "hello world"'), { text: "hello world" });
  assert.deepEqual(matchTypeIntent("Type the quick brown fox."), { text: "the quick brown fox" });
  assert.deepEqual(matchTypeIntent("please type dear sir"), { text: "dear sir" });
});

test("matchTypeIntent upgrades site-qualified typing to a search", async () => {
  const { matchTypeIntent } = await import("../lib/server/jarvis-brain");
  assert.deepEqual(matchTypeIntent("type hi in google"), { text: "hi", queryFor: "google" });
  assert.deepEqual(matchTypeIntent("type best laptops on youtube"), { text: "best laptops", queryFor: "youtube" });
  assert.deepEqual(matchTypeIntent("type charts into x"), { text: "charts", queryFor: "twitter" });
});

test("matchTypeIntent refuses topics and non-typing sentences", async () => {
  const { matchTypeIntent } = await import("../lib/server/jarvis-brain");
  assert.equal(matchTypeIntent("open Google and type hi"), null);
  assert.equal(matchTypeIntent("what type of music is this"), null);
  assert.equal(matchTypeIntent("type 2 diabetes symptoms"), null);
  assert.equal(matchTypeIntent("type"), null);
  assert.equal(matchTypeIntent(""), null);
});

test("the reported compound chain splits into completable segments", async () => {
  const { splitIntoCommands } = await import("../lib/server/jarvis-agent");
  assert.deepEqual(splitIntoCommands("open Google and type hi"), ["open Google", "type hi"]);
  assert.deepEqual(splitIntoCommands("open Google and type hi and press enter"), [
    "open Google",
    "type hi",
    "press enter",
  ]);
});
