import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {};", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "data:text/javascript,export {};") {
      return { format: "commonjs", source: "module.exports = {};", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

test("kernel status module exports a bounded pulse contract", async () => {
  const statusModule = await import("../lib/server/kernel/status");
  assert.equal(typeof statusModule.getKernelPulse, "function");
});
