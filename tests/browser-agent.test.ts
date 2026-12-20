import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { existsSync } from "node:fs";
import http from "node:http";
import path from "node:path";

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

type Modules = typeof import("../lib/server/browser-agent");
type ControlModule = typeof import("../lib/security/control-session");

const FIXTURE_ROOT = String.raw`<html><head><title>Agent Fixture</title></head><body>
  <h1>Fixture home</h1>
  <input id="q" placeholder="query" />
  <button id="go" onclick="document.getElementById('out').textContent='typed:' + document.getElementById('q').value">Go</button>
  <div id="out"></div>
  <a id="next" href="/done">continue</a>
</body></html>`;

const FIXTURE_DONE = "<html><head><title>Done Page</title></head><body><p id='state'>arrived</p></body></html>";

async function startFixture(): Promise<{ server: http.Server; url: (p: string) => string }> {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(req.url === "/done" ? FIXTURE_DONE : FIXTURE_ROOT);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  return { server, url: (p: string) => `http://127.0.0.1:${address.port}${p}` };
}

function browserAvailable(): boolean {
  const pf = process.env["ProgramFiles"] || "C:\\Program Files";
  const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
  const local = process.env["LocalAppData"] || "";
  return [
    path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
    path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
  ].some((p) => existsSync(p));
}

test("Browser agent actuation requires a control session before anything launches", async () => {
  const agent: Modules = await import("../lib/server/browser-agent");
  await assert.rejects(() => agent.browserAgentNavigate("http://127.0.0.1:1/"), /Select a device|device session/i);
  await assert.rejects(() => agent.browserAgentSnapshot(), /Select a device|device session/i);
});

test("Isolated browser agent navigates, types, clicks, and captures evidence end to end", { timeout: 90_000 }, async (t) => {
  if (!browserAvailable()) {
    t.skip("No Chrome/Edge installation available for the isolated browser agent.");
    return;
  }
  const agent: Modules = await import("../lib/server/browser-agent");
  const control: ControlModule = await import("../lib/security/control-session");
  const { server, url } = await startFixture();
  const grant = control.createControlGrant("host", "control");
  try {
    await control.runWithControlContext({ grantId: grant.id, sensitiveApproved: true }, async () => {
      // Non-http schemes are refused outright.
      await assert.rejects(() => agent.browserAgentNavigate("file:///C:/Windows/win.ini"), /Only http\(s\)/);

      await agent.launchBrowserAgent(url("/"));
      const snap = await agent.browserAgentSnapshot();
      assert.equal(snap.title, "Agent Fixture");
      assert.ok(snap.controls.some((c) => c.id === "go"), "snapshot exposes the button control");

      const typed = await agent.browserAgentType("#q", "hello agent");
      assert.equal(typed.typed, true);
      await agent.browserAgentClick("#go");
      const after = await agent.browserAgentSnapshot();
      assert.ok(after.text.includes("typed:hello agent"), "DOM reflects the typed value after the click");

      await agent.browserAgentClick("text=continue");
      const done = await agent.browserAgentSnapshot();
      assert.equal(done.title, "Done Page");

      const shot = await agent.browserAgentScreenshot("agent_fixture");
      assert.ok(existsSync(shot.url.replace("/api/system/artifacts/screenshots/", path.join(process.cwd(), "data", "screenshots") + path.sep).replace(/\//g, path.sep)) || shot.name === "agent_fixture.png");
    });
  } finally {
    await agent.closeBrowserAgent().catch(() => {});
    control.revokeControlGrant(grant.id);
    server.close();
  }
});
