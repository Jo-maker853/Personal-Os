import "server-only";

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertControlAccess, currentControlIsMutating } from "@/lib/security/control-session";
import { trackDesktopOperation } from "@/lib/security/desktop-lease";
import { isSystemLockedDown } from "@/lib/security/lockdown-state";
import { SystemBridgeError, resolveArtifactPath } from "@/lib/server/system-bridge";

// Isolated CDP browser agent. A separate browser process with its own profile
// runs headless on the host; the agent drives it over the DevTools protocol —
// semantic DOM grounding, real navigation, and screenshot evidence in the same
// artifacts vault the UI already reads. This is the audit's "Browser Agent":
// it never touches the user's signed-in desktop browser.

type CdpClient = {
  ws: WebSocket;
  nextId: () => number;
  send: (method: string, params?: Record<string, unknown>) => Promise<{ result?: Record<string, unknown>; [k: string]: unknown }>;
  waitEvent: (method: string, timeoutMs: number) => Promise<Record<string, unknown>>;
};

type BrowserState = {
  child: ChildProcess | null;
  cdp: CdpClient | null;
  wsUrl: string | null;
  startedAt: number;
};

const globalState = globalThis as typeof globalThis & { agenticBrowserAgent?: BrowserState };
const state: BrowserState = globalState.agenticBrowserAgent ??= { child: null, cdp: null, wsUrl: null, startedAt: 0 };

function profileDir(): string {
  return path.join(process.cwd(), "data", "browser-agent-profile");
}

function candidateBinaries(): string[] {
  const pf = process.env["ProgramFiles"] || "C:\\Program Files";
  const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const local = process.env["LocalAppData"] || "";
  return [
    path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
  ];
}

function assertBrowserAllowed() {
  if (isSystemLockedDown()) throw new SystemBridgeError("LOCKDOWN_ACTIVE", "Emergency stop is engaged.", false);
}

function assertHttpUrl(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SystemBridgeError("BAD_URL", `"${rawUrl.slice(0, 120)}" is not a valid URL.`, false);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new SystemBridgeError("SCHEME_REFUSED", `Only http(s) pages can be opened by the browser agent (got ${url.protocol}).`, false);
  }
  return url.toString();
}

function assertAlive(): CdpClient {
  assertBrowserAllowed();
  if (!state.cdp || !state.child || state.child.killed) {
    throw new SystemBridgeError("BROWSER_NOT_RUNNING", "The isolated browser agent is not running.", false);
  }
  return state.cdp;
}

function connectWebSocket(wsUrl: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.addEventListener("open", () => resolve(ws), { once: true });
    ws.addEventListener("error", () => reject(new SystemBridgeError("CDP_CONNECT_FAILED", "Could not reach the browser's DevTools socket.", true)), { once: true });
  });
}

async function makeCdp(wsUrl: string): Promise<CdpClient> {
  const ws = await connectWebSocket(wsUrl);
  let id = 0;
  const pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  const eventWaiters: Array<{ method: string; resolve: (v: Record<string, unknown>) => void }> = [];
  ws.addEventListener("message", (ev) => {
    let msg: { id?: number; method?: string; params?: Record<string, unknown>; error?: { message?: string } };
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (msg.id && pending.has(msg.id)) {
      const entry = pending.get(msg.id)!;
      pending.delete(msg.id);
      if (msg.error) entry.reject(new SystemBridgeError("CDP_ERROR", msg.error.message || "CDP command failed.", true));
      else entry.resolve((msg as { result?: Record<string, unknown> }).result || {});
      return;
    }
    if (msg.method) {
      const waiterIndex = eventWaiters.findIndex((w) => w.method === msg.method);
      if (waiterIndex >= 0) {
        const [waiter] = eventWaiters.splice(waiterIndex, 1);
        waiter.resolve(msg.params || {});
      }
    }
  });
  return {
    ws,
    nextId: () => ++id,
    send: (method, params: Record<string, unknown> = {}) =>
      trackDesktopOperation(() => new Promise((resolve, reject) => {
        const callId = ++id;
        pending.set(callId, { resolve, reject });
        ws.send(JSON.stringify({ id: callId, method, params }));
        setTimeout(() => {
          if (pending.has(callId)) {
            pending.delete(callId);
            reject(new SystemBridgeError("CDP_TIMEOUT", `${method} timed out.`, true));
          }
        }, 30_000);
      }), currentControlIsMutating()),
    waitEvent: (method, timeoutMs) =>
      new Promise((resolve, reject) => {
        eventWaiters.push({ method, resolve });
        setTimeout(() => {
          const idx = eventWaiters.findIndex((w) => w.method === method);
          if (idx >= 0) {
            eventWaiters.splice(idx, 1);
            reject(new SystemBridgeError("CDP_TIMEOUT", `Waiting for ${method} timed out.`, true));
          }
        }, timeoutMs);
      }),
  };
}

/** Launch (or reuse) the isolated headless browser and attach to its page target. */
export async function launchBrowserAgent(startUrl?: string): Promise<{ started: boolean; url: string; reused: boolean }> {
  assertBrowserAllowed();
  if (state.cdp && state.child && !state.child.killed) {
    const snapshot = await browserAgentSnapshot().catch(() => null);
    return { started: false, url: snapshot?.url || "about:blank", reused: true };
  }
  const binary = candidateBinaries().find((p) => existsSync(p));
  if (!binary) throw new SystemBridgeError("BROWSER_NOT_FOUND", "No Chrome or Edge installation found for the isolated browser agent.", false);
  const dir = profileDir();
  mkdirSync(dir, { recursive: true });
  mkdirSync(path.join(process.cwd(), "data"), { recursive: true });
  const portFile = path.join(dir, "DevToolsActivePort");
  try { rmSync(portFile, { force: true }); } catch {}
  const child = spawn(binary, [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${dir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--window-size=1280,800",
    "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  // The DevToolsActivePort file appears once the debug server binds.
  let port: number | null = null;
  for (let i = 0; i < 60 && !port; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (child.killed) throw new SystemBridgeError("BROWSER_EXITED", "The isolated browser exited during startup.", true);
    if (existsSync(portFile)) {
      port = Number(readFileSync(portFile, "utf8").split(/\r?\n/)[0]?.trim() || "");
    }
  }
  if (!port) {
    child.kill();
    throw new SystemBridgeError("CDP_CONNECT_FAILED", "The browser did not expose a DevTools port in time.", true);
  }
  const version = await fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()).catch(() => null) as { webSocketDebuggerUrl?: string } | null;
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json()).catch(() => []) as Array<{ type: string; webSocketDebuggerUrl?: string }>;
  const page = targets.find((t) => t.type === "page") || targets[0];
  const wsUrl = page?.webSocketDebuggerUrl;
  if (!wsUrl) throw new SystemBridgeError("CDP_CONNECT_FAILED", "No page target available on the DevTools socket.", true);
  state.child = child;
  state.cdp = await makeCdp(wsUrl);
  state.wsUrl = version?.webSocketDebuggerUrl || wsUrl;
  state.startedAt = Date.now();
  child.on("exit", () => {
    state.child = null;
    state.cdp = null;
  });
  if (startUrl) await browserAgentNavigate(startUrl);
  return { started: true, url: "about:blank", reused: false };
}

export async function browserAgentNavigate(rawUrl: string): Promise<{ url: string; title: string }> {
  assertControlAccess("control", true);
  assertBrowserAllowed();
  const url = assertHttpUrl(rawUrl);
  const cdp = assertAlive();
  cdp.send("Page.enable").catch(() => {});
  const loaded = cdp.waitEvent("Page.loadEventFired", 20_000).catch(() => null);
  await cdp.send("Page.navigate", { url });
  await loaded;
  return (await browserAgentSnapshot().then((s) => ({ url: s.url, title: s.title })));
}

export type BrowserSnapshot = {
  url: string;
  title: string;
  text: string;
  controls: Array<{ tag: string; id?: string; name: string; href?: string }>;
};

const SNAPSHOT_JS = `(() => {
  const controls = [...document.querySelectorAll('a,button,input,select,textarea,[role=button]')]
    .slice(0, 40)
    .map((e) => ({
      tag: e.tagName.toLowerCase(),
      id: e.id || undefined,
      name: ((e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || '') + '').trim().slice(0, 60),
      href: e instanceof HTMLAnchorElement ? e.href.slice(0, 140) : undefined,
    }));
  return JSON.stringify({
    url: location.href,
    title: document.title,
    text: (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').slice(0, 1200),
    controls,
  });
})()`;

export async function browserAgentSnapshot(): Promise<BrowserSnapshot> {
  assertControlAccess("observe");
  const cdp = assertAlive();
  const result = await cdp.send("Runtime.evaluate", { expression: SNAPSHOT_JS, returnByValue: true });
  try {
    return JSON.parse(String(result.result?.value || "{}")) as BrowserSnapshot;
  } catch {
    throw new SystemBridgeError("BAD_RESPONSE", "Could not read the page snapshot.", true);
  }
}

const CLICK_JS = `(sel) => {
  const find = () => {
    if (sel.startsWith('text=')) {
      const needle = sel.slice(5).toLowerCase();
      return [...document.querySelectorAll('a,button,[role=button]')].find((e) => ((e.textContent || '') + '').toLowerCase().includes(needle));
    }
    if (sel.startsWith('#')) return document.getElementById(sel.slice(1));
    return document.querySelector(sel);
  };
  const el = find();
  if (!el) return JSON.stringify({ ok: false, error: 'element not found' });
  el.scrollIntoView({ block: 'center' });
  el.click();
  return JSON.stringify({ ok: true, tag: el.tagName.toLowerCase(), text: ((el.textContent || '') + '').trim().slice(0, 80) });
}`;

export async function browserAgentClick(selector: string): Promise<{ clicked: boolean; detail: string }> {
  assertControlAccess("control", true);
  const cdp = assertAlive();
  if (!selector.trim()) throw new SystemBridgeError("MISSING_TARGET", "Provide a CSS selector or text=… target.", false);
  const result = await cdp.send("Runtime.evaluate", { expression: `(${CLICK_JS})(${JSON.stringify(selector.slice(0, 200))})`, returnByValue: true, userGesture: true });
  const parsed = JSON.parse(String(result.result?.value || '{"ok":false,"error":"no result"}')) as { ok: boolean; error?: string; tag?: string; text?: string };
  if (!parsed.ok) throw new SystemBridgeError("ELEMENT_NOT_FOUND", parsed.error || "Element not found.", false);
  await new Promise((r) => setTimeout(r, 350));
  return { clicked: true, detail: `${parsed.tag}${parsed.text ? ` "${parsed.text}"` : ""}` };
}

const TYPE_JS = `(sel, text) => {
  const find = () => {
    if (sel.startsWith('#')) return document.getElementById(sel.slice(1));
    return document.querySelector(sel);
  };
  const el = find();
  if (!el) return JSON.stringify({ ok: false, error: 'element not found' });
  el.focus();
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, text); else el.value = text;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return JSON.stringify({ ok: true, length: text.length });
}`;

export async function browserAgentType(selector: string, text: string): Promise<{ typed: boolean; characters: number }> {
  assertControlAccess("control", true);
  const cdp = assertAlive();
  if (!selector.trim()) throw new SystemBridgeError("MISSING_TARGET", "Provide a CSS selector for the input.", false);
  const result = await cdp.send("Runtime.evaluate", {
    expression: `(${TYPE_JS})(${JSON.stringify(selector.slice(0, 200))}, ${JSON.stringify(String(text).slice(0, 5000))})`,
    returnByValue: true,
  });
  const parsed = JSON.parse(String(result.result?.value || '{"ok":false}')) as { ok: boolean; error?: string; length?: number };
  if (!parsed.ok) throw new SystemBridgeError("ELEMENT_NOT_FOUND", parsed.error || "Element not found.", false);
  return { typed: true, characters: parsed.length || 0 };
}

/** Screenshot evidence saved into the shared artifacts vault. */
export async function browserAgentScreenshot(label?: string): Promise<{ name: string; url: string }> {
  assertControlAccess("observe");
  const cdp = assertAlive();
  const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
  const base = (label || `browser_${Date.now()}`).replace(/[^a-zA-Z0-9-_ ]/g, "").replace(/\s+/g, "_").slice(0, 60) || "browser";
  const fileName = `${base}.png`;
  const target = resolveArtifactPath("screenshots", fileName);
  writeFileSync(target, Buffer.from(String(shot.data || ""), "base64"));
  return { name: fileName, url: `/api/system/artifacts/screenshots/${encodeURIComponent(fileName)}` };
}

export async function closeBrowserAgent(): Promise<{ closed: boolean }> {
  assertBrowserAllowed();
  if (state.child && !state.child.killed) state.child.kill();
  state.child = null;
  state.cdp = null;
  return { closed: true };
}
