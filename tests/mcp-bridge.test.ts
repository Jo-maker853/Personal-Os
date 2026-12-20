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

type BridgeModule = typeof import("@/lib/server/mcp-bridge");
type PanicModule = typeof import("@/lib/security/panic");

// Dynamic imports inside tests so the server-only shim above is active before
// the app module graph (jarvis-agent chain) is loaded.
let bridge: BridgeModule;
let panic: PanicModule;
const loadModules = async () => {
  bridge ??= await import("@/lib/server/mcp-bridge");
  panic ??= await import("@/lib/security/panic");
};

type CallOutcome = {
  httpStatus: number;
  isError: boolean;
  result: Record<string, unknown> | undefined;
  rpcError: { code: number; message: string } | undefined;
};

const callTool = async (name: string, args: Record<string, unknown> = {}): Promise<CallOutcome> => {
  const outcome = await bridge.processMcpMessage(
    { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name, arguments: args } },
    "test",
  );
  assert.equal(outcome.status, 200);
  const body = outcome.body as {
    result?: { content: Array<{ text: string }>; isError: boolean };
    error?: { code: number; message: string };
  };
  return {
    httpStatus: outcome.status,
    isError: body.result ? body.result.isError : true,
    result: body.result ? (JSON.parse(body.result.content[0].text) as Record<string, unknown>) : undefined,
    rpcError: body.error,
  };
};

test("tools/list exposes a complete tool catalog with JSON schemas", async () => {
  await loadModules();
  const outcome = await bridge.processMcpMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "test");
  assert.equal(outcome.status, 200);
  const body = outcome.body as { result: { tools: Array<{ name: string; description: string; inputSchema: { type: string } }> } };
  const names = body.result.tools.map((tool) => tool.name);
  assert.ok(names.includes("system_status"));
  assert.ok(names.includes("jarvis_dispatch"));
  assert.ok(names.includes("panic"));
  assert.ok(names.includes("reset_lockdown"));
  for (const tool of body.result.tools) {
    assert.equal(typeof tool.description, "string");
    assert.ok(tool.description.length > 0);
    assert.equal(tool.inputSchema.type, "object");
  }
});

test("initialize returns protocol version and server info", async () => {
  await loadModules();
  const outcome = await bridge.processMcpMessage({ jsonrpc: "2.0", id: "abc", method: "initialize" }, "test");
  assert.equal(outcome.status, 200);
  const body = outcome.body as { result: { protocolVersion: string; serverInfo: { name: string } } };
  assert.equal(body.result.protocolVersion, "2024-11-05");
  assert.equal(body.result.serverInfo.name, "agentic-os");
});

test("malformed messages are rejected and unknown methods return -32601", async () => {
  await loadModules();
  const bad = await bridge.processMcpMessage({ nope: true }, "test");
  assert.equal(bad.status, 400);
  assert.equal((bad.body as { error: { code: number } }).error.code, -32600);

  const unknown = await bridge.processMcpMessage({ jsonrpc: "2.0", id: 2, method: "resources/list" }, "test");
  assert.equal(unknown.status, 200);
  assert.equal((unknown.body as { error: { code: number } }).error.code, -32601);
});

test("unknown tools return an Invalid params error", async () => {
  await loadModules();
  const outcome = await bridge.processMcpMessage(
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "not_a_tool" } },
    "test",
  );
  const body = outcome.body as { error?: { code: number }; result?: unknown };
  assert.equal(body.error?.code, -32602);
  assert.equal(body.result, undefined);
});

test("notifications are acknowledged with 202 and no body", async () => {
  await loadModules();
  const initialized = await bridge.processMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, "test");
  assert.equal(initialized.status, 202);
  assert.equal(initialized.body, null);
});

test("jarvis_dispatch refuses non-whitelisted actuation without touching the device", async () => {
  await loadModules();
  for (const sensitive of ["exec_py", "real_mouse_click", "shell_command", "uia_invoke"]) {
    const outcome = await callTool("jarvis_dispatch", { tool: sensitive });
    assert.equal(outcome.isError, false);
    assert.equal(outcome.result?.allowed, false, `${sensitive} must be refused`);
    assert.equal(outcome.result?.code, "TOOL_NOT_EXPOSED");
  }
});

test("whitelisted dispatch list contains no sensitive actuation tools", async () => {
  await loadModules();
  for (const forbidden of ["exec_py", "exec_command", "real_mouse_click", "real_type", "uia_invoke", "uia_set_value", "browser_agent_click", "browser_agent_type", "shell"]) {
    assert.ok(!bridge.MCP_DISPATCHABLE_TOOLS.has(forbidden), `${forbidden} must never be MCP-dispatchable`);
  }
  for (const required of ["get_system_status", "take_screenshot", "open_url", "set_volume"]) {
    assert.ok(bridge.MCP_DISPATCHABLE_TOOLS.has(required), `${required} should stay dispatchable`);
  }
  assert.ok(bridge.MCP_TOOL_DEFINITIONS.every((tool) => tool.inputSchema.type === "object"));
});

test("panic engages real lockdown; security_status reflects it; reset restores", async () => {
  await loadModules();
  const engaged = await callTool("panic", { reason: "mcp bridge test" });
  assert.equal(engaged.result?.lockedDown, true);
  assert.equal(engaged.result?.initiatedBy, "mcp:test");

  const during = await callTool("jarvis_dispatch", { tool: "get_system_status" });
  assert.equal(during.result?.allowed, false);
  assert.equal(during.result?.code, "LOCKDOWN_ACTIVE");

  const status = await callTool("security_status");
  assert.equal(status.result?.lockdown, true);
  const chain = status.result?.auditChain as { valid: boolean; totalEntries: number };
  assert.equal(chain.valid, true);
  assert.ok(chain.totalEntries >= 1, "lockdown audit entry must be chained");

  const reset = await callTool("reset_lockdown");
  assert.equal(reset.result?.reset, true);

  const after = await callTool("security_status");
  assert.equal(after.result?.lockdown, false);
  const chainAfter = after.result?.auditChain as { valid: boolean; totalEntries: number };
  assert.equal(chainAfter.valid, true);
  assert.ok(chainAfter.totalEntries >= 2, "lockdown and reset audit entries must be chained");
});

test("tools/call surfaces thrown errors as isError results", async () => {
  await loadModules();
  const outcome = await bridge.processMcpMessage(
    { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "cancel_deep_work", arguments: {} } },
    "test",
  );
  assert.equal(outcome.status, 200);
  const body = outcome.body as { result: { isError: boolean; content: Array<{ text: string }> } };
  assert.equal(body.result.isError, true);
  assert.match(body.result.content[0].text, /id is required/i);
});
