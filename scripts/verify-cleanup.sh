#!/usr/bin/env bash
# ==============================================================================
# Agentic OS - Automated Codebase Cleanup & UI Consolidation Verification Script
# ==============================================================================
set -euo pipefail

echo "=================================================================="
echo "  AGENTIC OS // CODEBASE CLEANUP & VERIFICATION GATE"
echo "=================================================================="

# 1. Dead Import Scan
echo ""
echo "[Step 1/5] Auditing for Dead Scratch Imports..."
SCRATCH_REFS=$(grep -rn --include="*.ts" --include="*.tsx" --include="*.js" --exclude-dir=".next" --exclude-dir="node_modules" "from [\"'].*scratch" . || true)

if [ -n "$SCRATCH_REFS" ]; then
    echo "❌ ERROR: Found residual imports referencing scratch/:"
    echo "$SCRATCH_REFS"
    exit 1
fi
echo "✅ Dead Import Scan Passed: 0 residual scratch imports detected."

# 2. Canonical Route Integrity
echo ""
echo "[Step 2/5] Verifying Canonical Route Pages..."
ROUTES=(
    "app/missions/page.tsx"
    "app/jarvis/page.tsx"
    "app/computer-use/page.tsx"
    "app/remote/page.tsx"
    "app/intelligence/page.tsx"
)

for route in "${ROUTES[@]}"; do
    if [ ! -f "$route" ]; then
        echo "❌ ERROR: Missing required route file: $route"
        exit 1
    fi
    echo "  ✓ Confirmed route: $route"
done
echo "✅ Canonical Route Pages Verified."

# 3. Component & Layout Shell Integrity
echo ""
echo "[Step 3/5] Verifying Unified Navigation Shell Components..."
COMPONENTS=(
    "components/layout/UnifiedNavBar.tsx"
    "components/layout/AppShell.tsx"
    "src/server/proactive-executive.ts"
    "app/api/executive/brief/route.ts"
)

for comp in "${COMPONENTS[@]}"; do
    if [ ! -f "$comp" ]; then
        echo "❌ ERROR: Missing required component: $comp"
        exit 1
    fi
    echo "  ✓ Confirmed component: $comp"
done
echo "✅ Navigation Shell Components Verified."

# 4. Test Suite Integrity Gate
echo ""
echo "[Step 4/5] Executing Test Suite Integrity Gate (Asserting >= 270 passed tests)..."
node scripts/verify-cleanup.mjs --test-only

# 5. Production Build Verification
echo ""
echo "[Step 5/5] Executing Next.js Production Build..."
npm run build

echo ""
echo "=================================================================="
echo "  🎉 ALL CODEBASE CLEANUP & CONSOLIDATION VERIFICATION GATES PASSED"
echo "=================================================================="
