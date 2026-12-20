#!/usr/bin/env node
/**
 * Cross-platform verification script for Agentic OS Codebase Cleanup & UI Consolidation.
 * Runs dead-import scans, route checks, test runner assertion (>= 270 passed tests),
 * and production build validation.
 */
import fs from "node:fs";
import path from "node:path";
import { execSync, spawnSync } from "node:child_process";

const rootDir = process.cwd();
const args = process.argv.slice(2);
const testOnly = args.includes("--test-only");

console.log("==================================================================");
console.log("  AGENTIC OS // CODEBASE CLEANUP & VERIFICATION AUDIT (NODE)");
console.log("==================================================================");

// Gate 1: Dead Import Scan
console.log("\n[Audit 1/5] Auditing for Dead Scratch Imports...");
function scanFilesForPattern(dir, pattern, extFilter) {
  let matches = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".next" || entry.name === ".git") {
      continue;
    }
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      matches = matches.concat(scanFilesForPattern(fullPath, pattern, extFilter));
    } else if (entry.isFile() && extFilter.some((ext) => entry.name.endsWith(ext))) {
      const content = fs.readFileSync(fullPath, "utf-8");
      if (pattern.test(content)) {
        matches.push(fullPath);
      }
    }
  }
  return matches;
}

const scratchImportRegex = /(from\s+["'].*scratch|import\(["'].*scratch)/;
const deadImports = scanFilesForPattern(rootDir, scratchImportRegex, [".ts", ".tsx", ".js", ".mjs"]);

if (deadImports.length > 0) {
  console.error("❌ FAILED: Found residual import references to scratch/:");
  deadImports.forEach((f) => console.error("  - " + path.relative(rootDir, f)));
  process.exit(1);
}
console.log("✅ Passed: 0 residual imports referencing scratch/ detected.");

// Gate 2: Route Navigation Integrity
console.log("\n[Audit 2/5] Verifying 5 Canonical Tab Routes...");
const requiredRoutes = [
  "app/missions/page.tsx",
  "app/jarvis/page.tsx",
  "app/computer-use/page.tsx",
  "app/remote/page.tsx",
  "app/intelligence/page.tsx",
];

for (const route of requiredRoutes) {
  const full = path.join(rootDir, route);
  if (!fs.existsSync(full)) {
    console.error(`❌ FAILED: Missing required canonical route file: ${route}`);
    process.exit(1);
  }
  console.log(`  ✓ Route confirmed: ${route}`);
}
console.log("✅ Passed: All 5 canonical routes verified.");

// Gate 3: Component Shell Integrity
console.log("\n[Audit 3/5] Verifying Unified Navigation Shell Components...");
const requiredComponents = [
  "components/layout/UnifiedNavBar.tsx",
  "components/layout/AppShell.tsx",
  "src/server/proactive-executive.ts",
  "src/server/briefing/tts-service.ts",
  "src/server/briefing/context-collector.ts",
  "src/server/telemetry/pc-health.ts",
  "src/server/db/schema-executive.sql",
  "app/api/executive/brief/route.ts",
];

for (const comp of requiredComponents) {
  const full = path.join(rootDir, comp);
  if (!fs.existsSync(full)) {
    console.error(`❌ FAILED: Missing required component: ${comp}`);
    process.exit(1);
  }
  console.log(`  ✓ Component confirmed: ${comp}`);
}
console.log("✅ Passed: Unified layout shell and executive subsystems intact.");

// Gate 4: Test Suite Integrity Gate
console.log("\n[Audit 4/5] Executing Test Suite Integrity Gate...");
console.log("  Running: npm test");

const testResult = spawnSync(
  "npx",
  ["tsx", "--test", "tests/*.test.ts", "tests/runtime/*.spec.ts", "tests/briefing/*.spec.ts"],
  {
    cwd: rootDir,
    stdio: "pipe",
    encoding: "utf-8",
    shell: true,
  },
);

const testOutput = (testResult.stdout || "") + (testResult.stderr || "");
const passMatch = testOutput.match(/# pass\s+(\d+)/);
const failMatch = testOutput.match(/# fail\s+(\d+)/);
const passedCount = passMatch ? parseInt(passMatch[1], 10) : 0;
const failedCount = failMatch ? parseInt(failMatch[1], 10) : 0;

console.log(`  Test Runner Results: ${passedCount} passed, ${failedCount} failed`);

if (testResult.status !== 0 || failedCount > 0) {
  console.error("❌ FAILED: Test suite encountered failures.");
  console.error(testOutput.slice(-2000));
  process.exit(1);
}

if (passedCount < 270) {
  console.error(`❌ FAILED: Expected >= 270 passing tests, but found ${passedCount}.`);
  process.exit(1);
}

console.log(`✅ Passed: Test suite verified with ${passedCount} passing tests (requirement: >= 270).`);

if (testOnly) {
  console.log("\n[Verification Complete] Test-only mode succeeded.");
  process.exit(0);
}

// Gate 5: Production Build Verification
console.log("\n[Audit 5/5] Executing Production Build (npm run build)...");
try {
  execSync("npm run build", { cwd: rootDir, stdio: "inherit" });
  console.log("✅ Passed: Production build completed with zero errors.");
} catch (err) {
  console.error("❌ FAILED: Production build failed:", err.message);
  process.exit(1);
}

console.log("\n==================================================================");
console.log("  🎉 ALL AUDITS AND VERIFICATION GATES PASSED SUCCESSFULLY!");
console.log("==================================================================");
