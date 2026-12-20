import "server-only";

// ---------------------------------------------------------------------------
// J.A.R.V.I.S. Brain — the deterministic layer of the analyze → think →
// execute pipeline. Everything here runs before (or instead of) the model:
// intent analysis for the live "AI Thinking" panel, the six capability modes,
// a hard safety guardrail against shutdown/restart-class power actions, and
// the fast intent matchers ported from the standalone voice-assistant brain
// (web/site search, browser & window control, time/date, battery).
// ---------------------------------------------------------------------------

// --- The six capability modes ------------------------------------------------

export type JarvisVoiceMode =
  | "general"
  | "deep_work"
  | "creative"
  | "system_control"
  | "learning"
  | "quick_actions";

export type JarvisModeSpec = {
  id: JarvisVoiceMode;
  label: string;
  subtitle: string;
  /**
   * Engine identity — each mode runs a DIFFERENT backend pipeline, not just a
   * different persona. Shown in the Voice Stage so the operator knows which
   * engine is live.
   */
  engine: string;
  engineTagline: string;
  /** Model behaviour addendum layered onto the base J.A.R.V.I.S. persona. */
  prompt: string;
  /** Agentic step budget for this mode. */
  maxSteps: number;
  /** Suggested voice commands shown in the Voice Stage. */
  chips: string[];
};

export const JARVIS_MODES: Record<JarvisVoiceMode, JarvisModeSpec> = {
  general: {
    id: "general",
    label: "General Assistant",
    subtitle: "Everyday tasks & control",
    engine: "Journal Engine",
    engineTagline: "Memory-grounded companion: recalls what it knows about you, then talks and acts across the whole PC.",
    prompt: `GENERAL ASSISTANT MODE (Journal Engine): The user is doing everyday work and you are their journaling companion — recall relevant memories before answering, act on device requests immediately, and note durable preferences with remember_fact. Balance conversation with action; keep answers helpful and reasonably concise.`,
    maxSteps: 8,
    chips: [
      "Open YouTube",
      "Open File Explorer",
      "Search for a file",
      "Control my mobile",
      "Summarize today's news",
      "Run a Python script",
      "Take a screenshot",
      "Check system status",
      "Start a deep work mission while I'm out",
    ],
  },
  deep_work: {
    id: "deep_work",
    label: "Deep Work",
    subtitle: "Think, research & write",
    engine: "Deep Work Engine",
    engineTagline: "Five-phase deliberate pipeline: frame → research → draft → refine → save to your Documents/Jarvis vault.",
    prompt: `DEEP WORK MODE: The user requested agentic, thorough work — research, code, quantitative analysis, or security review. Chain multiple tools: research_papers, analyze_web_page, start_background_job, exec_py, and delegate_subagent (FORGE-1 software, CIPHER-9 data, AEGIS-7 security, NEXUS-4 systems) to gather real evidence before answering. Cross-check at least two independent sources for factual claims, cite them, and deliver a structured, in-depth answer with clear sections. Do not stop at a surface answer.`,
    maxSteps: 12,
    chips: [
      "Write an essay on the future of AI and save it to my files",
      "Research recent papers on multi-agent systems",
      "Deep dive the latest AI safety debate and save a report",
      "Analyze the CPU and memory headroom of this PC",
      "Compare SQLite vs Postgres for a local dashboard",
      "Audit my system for security risks",
      "Run a deep work mission while I'm away",
    ],
  },
  creative: {
    id: "creative",
    label: "Creative",
    subtitle: "Ideas, writing, design",
    engine: "Creative Studio Engine",
    engineTagline: "Ideate → draft → polish pipeline for stories, scripts and copy — with optional file delivery.",
    prompt: `CREATIVE MODE: The user wants ideation, writing, naming, storytelling, or design direction. Lead with imagination — voice, rhythm, and vivid detail — while staying usable. Offer 2-3 distinct directions when a request is open-ended. Tools are still available (e.g. research for factual grounding) but the deliverable is the creative work itself.`,
    maxSteps: 6,
    chips: [
      "Write a short sci-fi story about a desktop AI and save it",
      "Write a poem about artificial intelligence",
      "Brainstorm names for my AI startup",
      "Draft a launch tweet for Agentic OS",
      "Design a tagline for Jarvis voice mode",
      "Give me 5 YouTube thumbnail ideas for an AI demo",
      "Run a creative production mission while I'm out",
    ],
  },
  system_control: {
    id: "system_control",
    label: "System Control",
    subtitle: "PC/Mobile automation",
    engine: "Actuation Engine",
    engineTagline: "Deterministic-first actuation of the PC and the paired phone: every command maps to one direct action.",
    prompt: `SYSTEM CONTROL MODE: The user wants direct actuation of the PC or the paired Android phone. Prefer the deterministic device tools (launch_application, find_and_open_file, manage_window, real_keyboard_type, control_volume, manage_processes, android_*) and act without narrating options. Report exactly what was executed, one line per action. Power actions (shutdown, restart, log off) are hard-blocked — never attempt them.`,
    maxSteps: 8,
    chips: [
      "Set volume to 40",
      "Minimize all windows",
      "Pause the video",
      "Next video",
      "Open YouTube on my phone",
      "Take a phone screenshot",
      "Kill the chrome process",
      "Lock my computer",
      "Manage my computer while I'm out",
    ],
  },
  learning: {
    id: "learning",
    label: "Learning",
    subtitle: "Tutoring & skill teaching",
    engine: "Skill Engine",
    engineTagline: "Teaches you — and learns from you: record a workflow once, then replay it on command after analysis.",
    prompt: `LEARNING MODE: The user wants to understand something. Teach step by step: start from what they likely know, build up with one clear idea at a time, use a concrete analogy or worked example, and end with a quick comprehension check or a suggested next topic. Use research tools when facts need grounding. Keep the tone encouraging, never condescending.`,
    maxSteps: 8,
    chips: [
      "Explain how neural networks learn",
      "Teach me Python decorators with examples",
      "What is a TCP handshake, step by step?",
      "Quiz me on cybersecurity fundamentals",
      "Run my morning routine",
      "Build me a full study pack while I'm out",
    ],
  },
  quick_actions: {
    id: "quick_actions",
    label: "Quick Actions",
    subtitle: "Fast commands & shortcuts",
    engine: "Fast Path Engine",
    engineTagline: "Deterministic fast paths only — one action, one sentence, zero deliberation.",
    prompt: `QUICK ACTIONS MODE: The user fired a short command. Execute it immediately with the deterministic fast path and reply in ONE short sentence. No preamble, no options, no follow-up questions unless the command is genuinely ambiguous.`,
    maxSteps: 4,
    chips: [
      "Mute",
      "New tab",
      "Next tab",
      "Zoom in",
      "Scroll down",
      "Play focus music on YouTube",
      "What time is it",
      "Battery status",
      "Start a deep work mission",
    ],
  },
};

export function isJarvisVoiceMode(value: unknown): value is JarvisVoiceMode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(JARVIS_MODES, value);
}

export function modeMaxSteps(mode: JarvisVoiceMode, fallback: number): number {
  return JARVIS_MODES[mode]?.maxSteps ?? fallback;
}

/**
 * Mission focus seeded into the Deep Work planner when a long-haul objective
 * escalates from a given voice mode, so each of the six sections of the voice
 * stage spawns specialist crews that fit how that mode works.
 */
export function deepWorkFocusForMode(mode: JarvisVoiceMode): "auto" | "research" | "journalism" | "software" | "desktop" | "analysis" {
  switch (mode) {
    case "deep_work": return "research";
    case "creative": return "journalism";
    case "system_control": return "desktop";
    case "learning": return "research";
    default: return "auto";
  }
}

// --- Hard safety guardrail ---------------------------------------------------
// Power lifecycle actions must NEVER execute, no matter how the request is
// phrased or which tool the planner picks. This is checked on the raw user
// text before any fast path or model call; the shell and script executors
// carry the same block as defense in depth.

const POWER_GUARD_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /\bshut(?:\s|-)?down\b/i, label: "shut down" },
  { re: /\b(?:restart|reboot|re-boot)\b[^.]{0,32}\b(?:pc|computer|machine|system|windows|laptop|desktop|it)\b/i, label: "restart the computer" },
  { re: /\b(?:restart|reboot)\s+(?:the\s+|my\s+)?(?:pc|computer|machine|system|windows|laptop)\b/i, label: "restart the computer" },
  { re: /\bpower\s?off\b/i, label: "power off" },
  { re: /\b(?:log|logged?)\s?off\b[^.]{0,24}\b(?:windows|pc|computer|user|session|me)\b/i, label: "log off" },
  { re: /\bsign\s?out\b[^.]{0,24}\b(?:windows|pc|computer|user|session|me)\b/i, label: "sign out" },
  { re: /\bfactory\s+reset\b/i, label: "factory reset" },
  { re: /\bformat\s+(?:the\s+)?(?:[a-z]:|disk|drive|hard\s?disk)/i, label: "disk format" },
  { re: /\bwipe\s+(?:the\s+)?(?:disk|drive|computer|pc)\b/i, label: "disk wipe" },
];

/** Returns a refusal line when the request asks for a forbidden power action. */
export function matchPowerGuardrail(raw: string): string | null {
  const text = (raw || "").trim();
  if (!text) return null;
  for (const pattern of POWER_GUARD_PATTERNS) {
    if (pattern.re.test(text)) {
      return `I'm afraid I can't ${pattern.label} your computer, Sir. Power lifecycle actions are hard-wired out of my capabilities — you'll need to do that one by hand. Everything else remains at your service.`;
    }
  }
  return null;
}

// --- Web & site search --------------------------------------------------------

const SEARCH_SITE_ALIASES: Record<string, string> = {
  youtube: "youtube", yt: "youtube",
  google: "google",
  bing: "bing",
  duckduckgo: "duckduckgo", duck: "duckduckgo",
  images: "images", image: "images",
  news: "news",
  scholar: "scholar",
  github: "github",
  reddit: "reddit",
  twitter: "twitter", x: "twitter",
  amazon: "amazon",
  ebay: "ebay",
  stackoverflow: "stackoverflow", "stack overflow": "stackoverflow",
  wikipedia: "wikipedia", wiki: "wikipedia",
  maps: "maps", map: "maps",
  netflix: "netflix",
  spotify: "spotify",
  imdb: "imdb",
  linkedin: "linkedin",
  pinterest: "pinterest",
  quora: "quora",
  medium: "medium",
};

export function buildWebSearchUrl(query: string, site?: string): string {
  const q = encodeURIComponent(query);
  switch (site) {
    case "youtube": return `https://www.youtube.com/results?search_query=${q}`;
    case "bing": return `https://www.bing.com/search?q=${q}`;
    case "duckduckgo": return `https://duckduckgo.com/?q=${q}`;
    case "images": return `https://www.google.com/search?tbm=isch&q=${q}`;
    case "news": return `https://news.google.com/search?q=${q}`;
    case "scholar": return `https://scholar.google.com/scholar?q=${q}`;
    case "github": return `https://github.com/search?q=${q}`;
    case "reddit": return `https://www.reddit.com/search/?q=${q}`;
    case "twitter": return `https://x.com/search?q=${q}`;
    case "amazon": return `https://www.amazon.com/s?k=${q}`;
    case "ebay": return `https://www.ebay.com/sch/i.html?_nkw=${q}`;
    case "stackoverflow": return `https://stackoverflow.com/search?q=${q}`;
    case "wikipedia": return `https://en.wikipedia.org/w/index.php?search=${q}`;
    case "maps": return `https://www.google.com/maps/search/${q}`;
    case "netflix": return `https://www.netflix.com/search?q=${q}`;
    case "spotify": return `https://open.spotify.com/search/${q}`;
    case "imdb": return `https://www.imdb.com/find/?q=${q}`;
    case "linkedin": return `https://www.linkedin.com/search/results/all/?keywords=${q}`;
    case "pinterest": return `https://www.pinterest.com/search/pins/?q=${q}`;
    case "quora": return `https://www.quora.com/search?q=${q}`;
    case "medium": return `https://medium.com/search?q=${q}`;
    default: {
      if (site && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(site)) {
        return `https://www.google.com/search?q=${q}+site:${encodeURIComponent(site)}`;
      }
      return `https://www.google.com/search?q=${q}`;
    }
  }
}

function cleanSearchQuery(value: string): string {
  return value
    .replace(/^(?:for|about|on)\s+/i, "")
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministic web-search detection. Returns null when the request is a
 * local file/app/device intent ("search for a file") so the device fast paths
 * keep priority. Query case is preserved for display. Ported and generalized
 * from the standalone brain's AdvancedCommandAnalyzer search intents.
 */
export function matchWebSearch(raw: string): { query: string; site?: string; label: string } | null {
  const original = (raw || "").trim().replace(/[.!?]+$/, "");
  const text = original.toLowerCase();
  if (!text) return null;

  // Local file / app / device intents never route to the web.
  if (/\b(?:files?|folders?|director(?:y|ies)|screenshots?)\b/.test(text) && !/\b(?:on|in)\s+(?:youtube|google|github|reddit|wikipedia)\b/.test(text)) {
    return null;
  }
  if (/\b(?:on my|on the|on this)\s+(?:phone|mobile|android|pc|computer)\b/.test(text)) {
    return null;
  }

  // "search the web for X" / "search online for X"
  let m = original.match(/^(?:please\s+)?search\s+(?:the\s+)?(?:web|internet|online)\s+(?:for\s+)?(.+)$/i);
  if (m) return { query: cleanSearchQuery(m[1]), label: "Searching the web" };

  // "google X" / "google for X"
  m = original.match(/^(?:please\s+)?google\s+(?:for\s+)?(.+)$/i);
  if (m) return { query: cleanSearchQuery(m[1]), site: "google", label: "Searching Google" };

  // "youtube search for X" / "search youtube for X" / "search on youtube for X"
  m = original.match(/^(?:search\s+(?:on\s+)?)?(youtube|github|reddit|amazon|ebay|stackoverflow|wikipedia|twitter|x|spotify|netflix|imdb|linkedin|pinterest|quora|medium)\s+search\s+(?:for\s+)?(.+)$/i);
  if (m) {
    const site = SEARCH_SITE_ALIASES[m[1].toLowerCase()] || m[1].toLowerCase();
    return { query: cleanSearchQuery(m[2]), site, label: `Searching ${site}` };
  }
  m = original.match(/^search\s+(?:on\s+)?(youtube|github|reddit|amazon|ebay|stackoverflow|wikipedia|twitter|x|spotify|netflix|imdb|linkedin|pinterest|quora|medium)\s+(?:for\s+)?(.+)$/i);
  if (m) {
    const site = SEARCH_SITE_ALIASES[m[1].toLowerCase()] || m[1].toLowerCase();
    return { query: cleanSearchQuery(m[2]), site, label: `Searching ${site}` };
  }

  // "search X on Y" / "look up X on Y"
  m = original.match(/^(?:search|look\s+up|find)\s+(.+?)\s+on\s+([a-z0-9 ]+)$/i);
  if (m) {
    const siteWord = m[2].trim().toLowerCase();
    const site = SEARCH_SITE_ALIASES[siteWord];
    if (site) return { query: cleanSearchQuery(m[1]), site, label: `Searching ${site}` };
    const domain = siteWord.match(/[a-z0-9.-]+\.[a-z]{2,}/);
    if (domain) return { query: cleanSearchQuery(m[1]), site: domain[0], label: `Searching ${domain[0]}` };
    return null; // "find my keys on the desk" — not a web search
  }

  // "wikipedia X" / "search wikipedia for X"
  m = original.match(/^(?:search\s+)?wikipedia\s+(?:for\s+)?(.+)$/i);
  if (m) return { query: cleanSearchQuery(m[1]), site: "wikipedia", label: "Searching Wikipedia" };

  // Bare "search (for) X" / "look up X" — generic web search.
  m = original.match(/^(?:please\s+)?(?:search\s+(?:for\s+)?|look\s+up\s+)(.+)$/i);
  if (m) {
    const query = cleanSearchQuery(m[1]);
    if (!query) return null;
    return { query, label: "Searching the web" };
  }

  return null;
}

// --- Browser, window and misc device intents ---------------------------------

export type BrainIntent =
  | { kind: "hotkey"; hotkey: string; reply: string; label: string }
  | { kind: "scroll"; direction: "up" | "down"; amount: number }
  | { kind: "window"; action: "minimize" | "maximize" | "restore" | "close" | "snap_left" | "snap_right"; label?: string }
  | { kind: "show_desktop" }
  | { kind: "restore_desktop" }
  | { kind: "lock" }
  | { kind: "battery" }
  | { kind: "time" }
  | { kind: "date" };

/** Keyboard/browser/window micro-commands executed without the model. */
export function matchDeviceMicroIntent(raw: string): BrainIntent | null {
  const text = (raw || "").trim().toLowerCase().replace(/[.!?]+$/, "");

  // Browser tabs
  let m = text.match(/^(?:please\s+)?(?:close|close\s+(?:this|the|current)|exit)\s+(?:this\s+|the\s+|current\s+)?tab\b/);
  if (m) return { kind: "hotkey", hotkey: "ctrl+w", reply: "Current tab closed.", label: "Closing the current tab" };

  m = text.match(/^(?:please\s+)?(?:switch\s+to\s+|go\s+to\s+the\s+)?(?:next|following)\s+tab\b/);
  if (m) return { kind: "hotkey", hotkey: "ctrl+tab", reply: "Switched to the next tab.", label: "Switching to the next tab" };

  m = text.match(/^(?:please\s+)?(?:switch\s+to\s+the\s+|go\s+to\s+the\s+)?(?:previous|last|prior)\s+tab\b/);
  if (m) return { kind: "hotkey", hotkey: "ctrl+shift+tab", reply: "Switched to the previous tab.", label: "Switching to the previous tab" };

  // Browser navigation
  m = text.match(/^(?:please\s+)?go\s+(?:back|to\s+the\s+previous\s+page)\b/);
  if (m) return { kind: "hotkey", hotkey: "alt+left", reply: "Navigated back.", label: "Navigating back" };

  m = text.match(/^(?:please\s+)?go\s+(?:forward|to\s+the\s+next\s+page)\b/);
  if (m) return { kind: "hotkey", hotkey: "alt+right", reply: "Navigated forward.", label: "Navigating forward" };

  m = text.match(/^(?:please\s+)?(?:refresh|reload)(?:\s+(?:the\s+|this\s+))?page\b/);
  if (m) return { kind: "hotkey", hotkey: "f5", reply: "Page refreshed.", label: "Refreshing the page" };

  // Zoom
  m = text.match(/^(?:please\s+)?zoom\s+in\b/);
  if (m) return { kind: "hotkey", hotkey: "ctrl+plus", reply: "Zoomed in.", label: "Zooming in" };
  m = text.match(/^(?:please\s+)?zoom\s+out\b/);
  if (m) return { kind: "hotkey", hotkey: "ctrl+minus", reply: "Zoomed out.", label: "Zooming out" };
  m = text.match(/^(?:please\s+)?(?:reset|restore|default|normal)\s+zoom\b/);
  if (m) return { kind: "hotkey", hotkey: "ctrl+0", reply: "Zoom reset to 100%.", label: "Resetting zoom" };

  // YouTube-style fullscreen when the request is about a video.
  m = text.match(/^(?:please\s+)?(?:make\s+(?:the\s+)?(?:video|youtube)\s+|youtube\s+|video\s+)?full\s?screen\b/);
  if (m && /video|youtube|movie/.test(text)) {
    return { kind: "hotkey", hotkey: "f", reply: "Toggled fullscreen on the video.", label: "Toggling video fullscreen" };
  }

  // Scroll
  m = text.match(/^(?:please\s+)?scroll\s+(down|up)(?:\s+(\d{1,2}))?\b/);
  if (m) {
    const direction = m[1] === "up" ? "up" : "down";
    const amount = Math.min(10, Math.max(1, Number(m[2] || 3)));
    return { kind: "scroll", direction, amount };
  }
  m = text.match(/^(?:please\s+)?(?:page\s+down|scroll\s+page\s+down)\b/);
  if (m) return { kind: "hotkey", hotkey: "pagedown", reply: "Paged down.", label: "Paging down" };
  m = text.match(/^(?:please\s+)?(?:page\s+up|scroll\s+page\s+up)\b/);
  if (m) return { kind: "hotkey", hotkey: "pageup", reply: "Paged up.", label: "Paging up" };

  // Windows & desktop
  m = text.match(/^(?:please\s+)?(?:show\s+(?:the\s+)?desktop|minimize\s+(?:all|every|everything)\b[^.]{0,20}(?:window)?)/);
  if (m) return { kind: "show_desktop" };

  m = text.match(/^(?:please\s+)?(?:bring\s+back|restore)\s+(?:all|every)\s+(?:my\s+)?windows\b/);
  if (m) return { kind: "restore_desktop" };

  m = text.match(/^(?:please\s+)?minimize\s+(?:this\s+|the\s+|current\s+)?(?:window|app|application)\b/);
  if (m) return { kind: "window", action: "minimize" };

  m = text.match(/^(?:please\s+)?(?:maximi[sz]e\s+(?:this\s+|the\s+|current\s+)?(?:window|app|application)|make\s+(?:this\s+|the\s+)?window\s+full\s?screen)\b/);
  if (m) return { kind: "window", action: "maximize" };

  m = text.match(/^(?:please\s+)?restore\s+(?:this\s+|the\s+|current\s+)?window\b/);
  if (m) return { kind: "window", action: "restore" };

  m = text.match(/^(?:please\s+)?(?:close|quit)\s+(?:this\s+|the\s+|current\s+)?window\b/);
  if (m) return { kind: "window", action: "close" };

  m = text.match(/^(?:please\s+)?snap\s+(?:this\s+|the\s+)?window\s+(?:to\s+the\s+)?(left|right)\b/);
  if (m) return { kind: "window", action: m[1] === "left" ? "snap_left" : "snap_right" };

  // Workstation lock (never power actions)
  m = text.match(/^(?:please\s+)?lock\s+(?:my\s+|the\s+|this\s+)?(?:computer|pc|workstation|screen|machine)\b/);
  if (m) return { kind: "lock" };

  // Info intents
  m = text.match(/^(?:what(?:'s| is|s)\s+the\s+|tell\s+me\s+the\s+|current\s+|check\s+(?:the\s+)?)time\b|\btime\s+(?:is\s+)?it\b/);
  if (m) return { kind: "time" };

  m = text.match(/^(?:what(?:'s| is|s)\s+(?:the\s+|today'?s\s+)|tell\s+me\s+the\s+|current\s+)date\b|^(?:what\s+day\s+is\s+it)\b/);
  if (m) return { kind: "date" };

  m = text.match(/^(?:what(?:'s| is)\s+the\s+)?(?:battery\s+(?:status|level|percentage|life)|check\s+(?:the\s+)?battery|how\s+much\s+battery)\b/);
  if (m) return { kind: "battery" };

  return null;
}

/** Deterministic answers for the clock intents (no model round-trip). */
export function timeDateReply(intent: "time" | "date"): string {
  const now = new Date();
  if (intent === "time") {
    return `The time is ${now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}, Sir.`;
  }
  return `Today is ${now.toLocaleDateString([], { weekday: "long", year: "numeric", month: "long", day: "numeric" })}.`;
}

// --- Android / phone deterministic intents -----------------------------------
// The Actuation Engine routes the paired phone without a model round-trip.
// These MUST run before the browser open-destination fast path, otherwise
// "open youtube on my phone" would match the plain "open youtube" rule and
// light up the PC instead.

export type AndroidIntent =
  | { kind: "status" }
  | { kind: "screenshot" }
  | { kind: "home" }
  | { kind: "back" }
  | { kind: "open_app"; app: string }
  | { kind: "open_url"; url: string }
  | { kind: "type"; text: string };

export const ANDROID_APP_NAMES = new Set([
  "chrome", "youtube", "settings", "camera", "whatsapp", "instagram", "gmail",
  "maps", "spotify", "phone", "messages", "playstore", "play store", "calendar", "photos",
]);

export function normalizeAndroidAppName(app: string): string {
  const clean = app.trim().toLowerCase();
  return clean === "play store" ? "playstore" : clean;
}

/** "open youtube on my phone", "take a phone screenshot", "phone status"… */
export function matchAndroidIntent(raw: string): AndroidIntent | null {
  const text = (raw || "").trim().toLowerCase().replace(/[.!?]+$/, "");
  if (!/\b(?:phone|mobile|android)\b/.test(text)) return null;

  let m = text.match(/^(?:please\s+)?(?:open|launch|start|go\s+to)\s+([a-z0-9 ]+?)\s+(?:app\s+)?on\s+(?:my|the)\s+(?:phone|mobile|android)$/);
  if (m) {
    const app = normalizeAndroidAppName(m[1]);
    if (ANDROID_APP_NAMES.has(app)) return { kind: "open_app", app };
  }

  m = text.match(/^(?:please\s+)?(?:take|capture|get)\s+(?:a\s+)?(?:phone|mobile|android)\s+(?:screen\s*)?screenshot$/)
    || text.match(/^(?:please\s+)?screenshot\s+(?:my|the)\s+(?:phone|mobile|android)$/);
  if (m) return { kind: "screenshot" };

  if (/^(?:please\s+)?(?:check\s+)?(?:my\s+|the\s+)?(?:phone|mobile|android)\s+(?:status|connection|connection status)$/.test(text)) {
    return { kind: "status" };
  }
  if (/^(?:please\s+)?(?:go\s+)?home(?:\s+on\s+(?:my|the)\s+(?:phone|mobile|android))?$/.test(text)
    || /^(?:please\s+)?(?:phone|mobile|android)\s+home$/.test(text)) {
    return { kind: "home" };
  }
  if (/^(?:please\s+)?(?:go\s+)?back(?:\s+on\s+(?:my|the)\s+(?:phone|mobile|android))?$/.test(text)
    || /^(?:please\s+)?(?:phone|mobile|android)\s+back$/.test(text)) {
    return { kind: "back" };
  }

  m = text.match(/^(?:please\s+)?type\s+"([^"]+)"\s+on\s+(?:my|the)\s+(?:phone|mobile|android)$/)
    || text.match(/^(?:please\s+)?type\s+(.+?)\s+on\s+(?:my|the)\s+(?:phone|mobile|android)$/);
  if (m) return { kind: "type", text: m[1].trim() };

  m = text.match(/^(?:please\s+)?open\s+(https?:\/\/\S+)\s+on\s+(?:my|the)\s+(?:phone|mobile|android)$/);
  if (m) return { kind: "open_url", url: m[1] };

  return null;
}

/** "close chrome" / "quit spotify" — maps a bare app name to process stop. */
export function matchCloseAppIntent(raw: string): { app: string } | null {
  const text = (raw || "").trim().toLowerCase().replace(/[.!?]+$/, "");
  const m = text.match(/^(?:please\s+)?(?:close|quit|exit|stop|kill)\s+(?:the\s+)?([a-z0-9][a-z0-9 ._-]{0,30}?)(?:\s+(?:app|application|program|process))?$/);
  if (!m) return null;
  const app = m[1].trim();
  if (!app || /\b(tab|window|all|everything|them|it)\b/.test(app)) return null;
  return { app };
}

/**
 * "type hello world" / 'type "hi"' — literal keyboard input to the focused
 * window. Compound chains like "open Google and type hi" depend on this
 * firing deterministically; without it the segment falls to the model, which
 * has no idea the browser is already open and re-plans the whole request.
 * "type hi in google" upgrades to a real site search instead of raw typing.
 */
export function matchTypeIntent(raw: string): { text: string; queryFor?: string } | null {
  const text = (raw || "").trim();
  const m = text.match(/^(?:please\s+)?type\s+["“']?(.+?)["”']?[.!?]*$/i);
  if (!m) return null;
  let content = m[1].trim();
  if (!content || content.length > 500) return null;
  // "type 2 diabetes", "type 10 fast" — numeric lead-ins are topics, not input.
  if (!/^[a-z"“']/i.test(content)) return null;
  const inDest = content.match(/\s+(?:in|on|into|at)\s+(google|youtube|github|arxiv|twitter|x|reddit)\s*$/i);
  if (inDest) {
    content = content.slice(0, inDest.index).trim().replace(/^["“']|["”']$/g, "");
    if (!content) return null;
    const site = inDest[1].toLowerCase();
    return { text: content, queryFor: site === "x" ? "twitter" : site };
  }
  return { text: content };
}

// --- Deep Work / Creative request classifiers ---------------------------------
// The mode engines intercept the agentic loop only when the request is really
// a long-form or research task; device commands in those modes still take the
// deterministic fast paths.

export function isDeepWorkRequest(raw: string): boolean {
  const text = (raw || "").trim().toLowerCase();
  if (text.length < 12) return false;
  return /\b(write|draft|compose|author)\b[^.]{0,60}\b(essay|article|report|paper|whitepaper|white\s+paper|review|analysis|deep\s+dive|dossier|letter|doc|documentation)\b/.test(text)
    || /\b(deep\s+dive|deep\s+research|research\s+(?:and\s+)?(?:write|report|paper)|in-?depth\s+(?:analysis|report|study)|state\s+of\s+the)\b/.test(text)
    || /\b(analyze|analyse|audit|evaluate|compare|investigate|research)\b[^.]{0,50}\b(system|cpu|memory|architecture|design|security|performance|trade-?offs?|papers?|market|industry|data|trend)/.test(text)
    || /\bcompare\b[^.]{0,40}\b(?:vs\.?|versus|against)\b/.test(text);
}

export function isCreativeRequest(raw: string): boolean {
  const text = (raw || "").trim().toLowerCase();
  if (text.length < 8) return false;
  if (isDeepWorkRequest(text)) return false;
  return /\b(write|draft|compose|brainstorm|come\s+up\s+with|give\s+me|create|design|name)\b[^.]{0,60}\b(story|poem|poetry|song|lyrics|script|screenplay|tagline|slogan|tweet|caption|ideas?|names?|headline|jingle|blurb|pitch)\b/.test(text)
    || /\bbrainstorm\b/.test(text);
}

// --- Long-haul (Deep Work mission) classifier ---------------------------------
// Detects objectives that should escalate from any voice mode or chat into a
// durable, multi-agent Deep Work mission: the operator hands off one big task
// and walks away. Deliberately requires explicit hand-off phrasing so ordinary
// chat never spawns background missions by accident.

export function isLongHaulRequest(raw: string): boolean {
  const text = (raw || "").trim().toLowerCase();
  if (text.length < 16) return false;
  if (/^(?:what\b|how\b|explain\b|describe\b|(?:can|could) you explain\b|do not\b|don't\b|never\b|pause\b|cancel\b|stop\b|resume\b|status\b)/.test(text)) return false;
  if (/\b(?:start|launch|begin)\s+(?:a\s+)?deep[-\s]?work\b/.test(text)) return true;
  if (/\bdeep[-\s]?work\s+(mission|mode\s+mission|on)\b/.test(text)) return true;
  if (/\b(long[-\s]?(?:haul|running)\s+(?:task|project|mission|job)|autonomous\s+(?:mission|task|project)|background\s+mission)\b/.test(text)) return true;
  if (/\b(?:while\s+i'?m\s+(?:away|out|gone|off|not\s+here|outside)|until\s+i(?:'m| am)\s+back|manage\s+(?:my|the|everything)\s+(?:computer|pc|everything)\s+while)\b/.test(text)) return true;
  if (/\b(?:handle|take\s+care\s+of|manage|work\s+on)\s+everything\b/.test(text)) return true;
  if (/\bspend\s+the\s+next\s+(?:hour|two|few\s+hours|couple\s+of\s+hours)\b/.test(text)) return true;
  if (/\bkeep\s+(?:working|going)\s+(?:on|until|while)\b/.test(text)) return true;
  if (/\b(?:start\s+to\s+finish|end\s+to\s+end|from\s+scratch)\b[^.]{0,60}\b(?:mission|project|task|build|research|report)\b/.test(text)) return true;
  if (/\bresearch\b[^.]{0,80}\b(?:and|then)\b[^.]{0,80}\b(?:write|build|create|publish)\b[^.]{0,40}\b(?:report|article|essay|paper|app|tool|project)\b/.test(text) && /\b(?:mission|while|away|hours)\b/.test(text)) return true;
  if (/\btake\s+over\s+(?:my|the)\s+(?:computer|pc|workstation)\b/.test(text)) return true;
  if (/\bi(?:'m| am)\s+(?:going|heading)\s+(?:out|outside|away)\b/.test(text) && /\b(research|write|build|work|task|terminal|manage)\b/.test(text)) return true;
  if (/\bspend\s+(?:the\s+next\s+)?\d+\s+(?:minutes?|hours?)\b/.test(text)) return true;
  return false;
}

export function matchDeepWorkControl(raw: string): { action: "status" | "pause" | "resume" | "cancel"; missionId?: string } | null {
  const match = raw.trim().match(/^(?:please\s+)?(status|pause|resume|cancel|stop|check)\s+(?:(?:the|my|current)\s+)?(?:deep[-\s]?work(?:\s+mission)?|mission(?:\s+(dwm_[a-z0-9_]+))?)(?:\s+(dwm_[a-z0-9_]+))?[.!?]?$/i);
  if (!match) return null;
  const verb = match[1].toLowerCase();
  return { action: verb === "stop" ? "cancel" : verb === "check" ? "status" : verb as "status" | "pause" | "resume" | "cancel", missionId: match[2] || match[3] };
}

// --- Request analysis (drives the live "AI Thinking" panel) -------------------

export type RequestAnalysis = {
  domain: "web" | "device" | "media" | "system" | "research" | "creative" | "learning" | "task" | "conversation";
  intent: string;
  plan: string[];
};

const PLAN_SEPARATORS = /\s+(?:and then|and after that|after that|after which|, and then|, then|then|, and|and also|also|, and|and|plus)\s+/i;

function labelSegment(segment: string): string {
  const text = segment.trim().toLowerCase();
  if (!text) return "";
  const search = matchWebSearch(text);
  if (search) return `${search.label} — "${search.query}"`;
  if (/^(?:open|launch|start|run)\b/.test(text)) {
    if (/\b(?:phone|mobile|android)\b/.test(text)) return `Android: ${text}`;
    return `Open ${text.replace(/^(?:open|launch|start|run)\s+/, "")}`;
  }
  if (/^(?:close|exit|quit|kill)\b/.test(text)) return `Close ${text.replace(/^(?:close|exit|quit|kill)\s+/, "")}`;
  if (/\bvolume\b/.test(text)) return `Volume control — ${text}`;
  if (/^(?:play|pause|resume|skip)\b/.test(text)) return `Media — ${text}`;
  if (/\bscreenshot\b/.test(text)) return "Capture the screen";
  if (/\b(system|pc|computer|battery|cpu|ram|memory)\b/.test(text)) return "System telemetry";
  if (/\b(find|locate|search for)\b.*\.\w{2,4}\b/.test(text)) return `Locate file — ${text}`;
  if (/^(?:research|analyze|investigate|compare)\b/.test(text)) return `Deep analysis — ${text}`;
  if (/^(?:write|draft|compose|brainstorm|design|create)\b/.test(text)) return `Creative work — ${text}`;
  if (/^(?:explain|teach|how does|what is|why does)\b/.test(text)) return `Explanation — ${text}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Analyze the raw request into a domain, a one-line intent and a human-readable
 * plan. Display-only: it powers the Voice Stage status panel so the operator
 * sees Jarvis analyze → think → execute in real time.
 */
export function analyzeRequest(raw: string): RequestAnalysis {
  const text = (raw || "").trim();
  if (!text) return { domain: "conversation", intent: "Standing by", plan: [] };

  const segments = text
    .split(PLAN_SEPARATORS)
    .map((s) => s.trim())
    .filter(Boolean);
  const plan = segments.slice(0, 6).map(labelSegment).filter(Boolean);

  const lower = text.toLowerCase();
  let domain: RequestAnalysis["domain"] = "conversation";
  if (/\b(research|papers?|arxiv|deep dive|analyze .+(data|metrics|log)|audit)\b/.test(lower)) domain = "research";
  else if (/\b(write|poem|story|brainstorm|design|tagline|tweet|draft|ideas?)\b/.test(lower)) domain = "creative";
  else if (/\b(explain|teach|tutorial|how does|why does|quiz me)\b/.test(lower)) domain = "learning";
  else if (matchWebSearch(lower)) domain = "web";
  else if (/\b(play|pause|youtube|song|music|video|volume|mute)\b/.test(lower)) domain = "media";
  else if (/\b(screenshot|battery|cpu|ram|system status|process|window|tab|task ?manager)\b/.test(lower)) domain = "system";
  else if (/\b(phone|mobile|android)\b/.test(lower)) domain = "device";
  else if (/\b(open|launch|close|kill|type|click|file|folder)\b/.test(lower)) domain = "device";
  else if (/\b(task|reminder|schedule)\b/.test(lower)) domain = "task";

  return {
    domain,
    intent: plan[0] || text.slice(0, 64),
    plan: plan.length ? plan : [text.slice(0, 64)],
  };
}

// --- Script-executor guard (defense in depth for exec_py / exec command) ------

const SCRIPT_POWER_PATTERNS = [
  "shutdown.exe",
  "shutdown /",
  "shutdown -",
  '"shutdown',
  "'shutdown",
  "restart-computer",
  "stop-computer",
  "exitwindowsex",
  "initiatesystemshutdown",
  "wmic os where",
  "rundll32.exe user32.dll,exitwindowsexec",
];

/**
 * True when script code or a shell string attempts a power lifecycle action.
 * Used by the exec_py and execute_command executors so even model-authored
 * code can never shut the workstation down.
 */
export function containsPowerAction(code: string): string | null {
  const lowered = (code || "").toLowerCase();
  for (const pattern of SCRIPT_POWER_PATTERNS) {
    if (lowered.includes(pattern)) return pattern;
  }
  if (/\bshutdown\b\s*(?:\/|-\s?[rs]|\.exe)/.test(lowered)) return "shutdown command";
  return null;
}
