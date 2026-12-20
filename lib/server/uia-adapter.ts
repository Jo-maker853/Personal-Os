import "server-only";

import { exec } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { assertControlAccess, currentControlIsMutating } from "@/lib/security/control-session";
import { trackDesktopOperation } from "@/lib/security/desktop-lease";
import { resolveUiaElement, type UiaResolvedTarget } from "@/lib/server/uia-observation";
import { SystemBridgeError } from "@/lib/server/system-bridge";

const execAsync = promisify(exec);

// Windows UI Automation adapter: semantic grounding (element ids/names/patterns)
// instead of screenshot coordinates. The dump is read-only and never reads
// values; actuation requires a control session and rides the same sensitive
// approval path as raw input. Password fields are refuse-to-touch.

export type UiaElementSnapshot = {
  automationId: string;
  name: string;
  type: string;
  className: string;
  enabled: boolean;
  rect: [number, number, number, number];
  invoke: boolean;
  value: boolean;
  password: boolean;
};

type UiaArgs = { title?: string; automationId?: string; name?: string; value?: string; maxNodes?: number; matcher?: string };

/** Actuation target: direct identity args, or index-based resolution from a captured observation. */
type UiaActuationArgs = {
  title?: string;
  automationId?: string;
  name?: string;
  observationId?: string;
  elementIndex?: number;
};

const UIA_PREAMBLE = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$uia = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('%ARGS%')) | ConvertFrom-Json

function Test-UiaPattern($el, $pattern) {
  try { $null = $el.GetCurrentPattern($pattern); return $true } catch { return $false }
}

function Find-UiaWindow {
  $root = [System.Windows.Automation.AutomationElement]::RootElement
  $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)
  $windows = $root.FindAll([System.Windows.Automation.TreeScope]::Children, $cond)
  $title = [string]$uia.title
  if ($title) {
    foreach ($w in $windows) {
      $n = [string]$w.Current.Name
      if ($n -and $n.ToLower().Contains($title.ToLower())) { return $w }
    }
    throw (New-Object System.Exception("WINDOW_NOT_FOUND: no window title contains '$title'"))
  }
  $focused = [System.Windows.Automation.AutomationElement]::FocusedElement
  if ($focused) {
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $cur = $focused
    for ($i = 0; $i -lt 12 -and $cur; $i++) {
      if ($cur.Current.ControlType.ProgrammaticName -eq 'ControlType.Window') { return $cur }
      try { $cur = $walker.GetParent($cur) } catch { break }
    }
  }
  if ($windows.Count -gt 0) { return $windows[0] }
  throw (New-Object System.Exception("WINDOW_NOT_FOUND: no top-level windows"))
}

function Find-UiaElement($root, $matcher) {
  $stack = New-Object 'System.Collections.Generic.List[object]'
  $stack.Add($root) | Out-Null
  $guard = 0
  while ($stack.Count -gt 0) {
    $cur = $stack[$stack.Count - 1]
    $stack.RemoveAt($stack.Count - 1)
    $guard++
    if ($guard -gt 1500) { break }
    try {
      $c = $cur.Current
      $isMatch = $false
      if ($matcher.StartsWith('#')) { $isMatch = ($c.AutomationId -eq $matcher.Substring(1)) }
      elseif ($matcher) {
        $n = [string]$c.Name
        $isMatch = ($n -eq $matcher) -or ($n -and $n.ToLower().Contains($matcher.ToLower()))
      }
      if ($isMatch) { return $cur }
    } catch {}
    try { $child = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetFirstChild($cur) } catch { $child = $null }
    while ($child) {
      $stack.Add($child) | Out-Null
      try { $child = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetNextSibling($child) } catch { break }
    }
  }
  return $null
}
`;

async function runUia(script: string, args: UiaArgs, timeoutMs = 15_000): Promise<string> {
  return trackDesktopOperation(() => runUiaOwned(script, args, timeoutMs), currentControlIsMutating());
}
async function runUiaOwned(script: string, args: UiaArgs, timeoutMs: number): Promise<string> {
  const dir = mkdtempSync(path.join(tmpdir(), "cc-uia-"));
  const file = path.join(dir, "uia.ps1");
  try {
    writeFileSync(file, script.replace("%ARGS%", Buffer.from(JSON.stringify(args), "utf8").toString("base64")), "utf8");
    const { stdout } = await execAsync(
      `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${file}"`,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
    );
    return stdout;
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

function parseUiaOutput<T>(stdout: string): T {
  const trimmed = stdout.trim();
  if (!trimmed) throw new SystemBridgeError("EMPTY_RESPONSE", "UI Automation returned no data.", true);
  const lastLine = trimmed.split(/\r?\n/).filter(Boolean).pop() || trimmed;
  try {
    return JSON.parse(lastLine) as T;
  } catch {
    throw new SystemBridgeError("BAD_RESPONSE", "Could not parse the UI Automation response.", true);
  }
}

function humanizeError(err: unknown): never {
  const message = err instanceof Error ? err.message : String(err);
  const code = /WINDOW_NOT_FOUND|ELEMENT_NOT_FOUND|NOT_INVOKABLE|NOT_SETTABLE|PASSWORD_REFUSED/.exec(message)?.[0];
  if (code) throw new SystemBridgeError(code, message, false);
  throw new SystemBridgeError("UIA_FAILED", message, true);
}

/**
 * Index-based actuation resolution (Codex sky-style element_index): a prior
 * captureUiaObservation assigns stable 1-based indices; resolving the
 * (observationId, elementIndex) pair yields the concrete AutomationId/name plus
 * the window title it was observed on, then the existing automationId-or-name
 * path runs unchanged. Typed observation errors surface as clear failures, so
 * wrong model args can never crash the broker.
 */
function resolveActuationTarget(args: UiaActuationArgs): { title?: string; automationId?: string; name?: string; password: boolean } {
  if (args.observationId === undefined && args.elementIndex === undefined) {
    return { title: args.title, automationId: args.automationId, name: args.name, password: false };
  }
  if (!args.observationId || typeof args.elementIndex !== "number") {
    throw new SystemBridgeError(
      "UIA_ELEMENT_NOT_FOUND",
      "To act on an observed element, provide both observationId and elementIndex (capture them with uia_observe first).",
      false,
    );
  }
  const target: UiaResolvedTarget = resolveUiaElement(args.observationId, args.elementIndex);
  // The observed window title retargets actuation, so an index from one
  // observation can never actuate a different window.
  return { title: target.windowTitle || args.title, automationId: target.automationId || undefined, name: target.name || undefined, password: target.password };
}

/** Read-only semantic snapshot of a window's UI Automation tree (focused window by default). */
export async function listUiaElements(args: UiaArgs = {}): Promise<{ window: string; count: number; elements: UiaElementSnapshot[] }> {
  assertControlAccess("observe");
  const maxNodes = Math.min(Math.max(args.maxNodes || 220, 10), 400);
  const script = `${UIA_PREAMBLE}
$target = Find-UiaWindow
$out = New-Object 'System.Collections.Generic.List[object]'
function Walk-Uia($el, $depth) {
  if ($out.Count -ge ${maxNodes} -or $depth -gt 9) { return }
  try {
    $c = $el.Current
    $r = $c.BoundingRectangle
    $entry = [ordered]@{
      automationId = [string]$c.AutomationId
      name = ([string]$c.Name)
      type = ($c.ControlType.ProgrammaticName -replace '^ControlType\\.', '')
      className = [string]$c.ClassName
      enabled = [bool]$c.IsEnabled
      rect = @([int]$r.X, [int]$r.Y, [int]$r.Width, [int]$r.Height)
      invoke = (Test-UiaPattern $el ([System.Windows.Automation.InvokePattern]::Pattern))
      value = (Test-UiaPattern $el ([System.Windows.Automation.ValuePattern]::Pattern))
      password = $false
    }
    try {
      $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
      $entry.password = [bool]$vp.Current.IsPassword
    } catch {}
    if ($entry.name.Length -gt 120) { $entry.name = $entry.name.Substring(0, 120) }
    $out.Add([pscustomobject]$entry) | Out-Null
  } catch { return }
  try { $child = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetFirstChild($el) } catch { return }
  while ($child) {
    Walk-Uia $child ($depth + 1)
    try { $child = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetNextSibling($child) } catch { break }
  }
}
Walk-Uia $target 0
@{ window = [string]$target.Current.Name; count = $out.Count; elements = $out } | ConvertTo-Json -Depth 4 -Compress`;
  try {
    return parseUiaOutput(await runUia(script, { ...args, maxNodes }));
  } catch (err) {
    humanizeError(err);
  }
}

/** Invoke a control by AutomationId ('#id'), visible name, or (observationId, elementIndex) from a captured observation. */
export async function uiaInvoke(args: UiaActuationArgs): Promise<{ invoked: boolean; method: string }> {
  assertControlAccess("control", true);
  const { title, automationId, name } = resolveActuationTarget(args);
  const matcher = automationId ? `#${automationId}` : (name || "").trim();
  if (!matcher || matcher === "#") throw new SystemBridgeError("MISSING_TARGET", "Provide automationId or name of the control.", false);
  const script = `${UIA_PREAMBLE}
$target = Find-UiaWindow
$el = Find-UiaElement $target ([string]$uia.matcher)
if (-not $el) { throw (New-Object System.Exception("ELEMENT_NOT_FOUND: '$([string]$uia.matcher)'")) }
try {
  $inv = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
  $inv.Invoke()
  @{ invoked = $true; method = 'invoke' } | ConvertTo-Json -Compress
} catch {
  try {
    $pt = $el.GetClickablePoint()
    Add-Type -Namespace UiaWin -Name Native -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, System.UIntPtr e);
'@
    [UiaWin.Native]::SetCursorPos([int]$pt.X, [int]$pt.Y) | Out-Null
    Start-Sleep -Milliseconds 60
    [UiaWin.Native]::mouse_event(2, 0, 0, 0, [System.UIntPtr]::Zero)
    Start-Sleep -Milliseconds 40
    [UiaWin.Native]::mouse_event(4, 0, 0, 0, [System.UIntPtr]::Zero)
    @{ invoked = $true; method = 'click' } | ConvertTo-Json -Compress
  } catch {
    throw (New-Object System.Exception("NOT_INVOKABLE: element has no invoke pattern or clickable point"))
  }
}`;
  try {
    return parseUiaOutput(await runUia(script, { title, matcher }, 20_000));
  } catch (err) {
    humanizeError(err);
  }
}

/** Set a text value by AutomationId ('#id'), name, or (observationId, elementIndex). Password fields are refused. */
export async function uiaSetValue(args: UiaActuationArgs & { value: string }): Promise<{ set: boolean }> {
  assertControlAccess("control", true);
  const { title, automationId, name, password } = resolveActuationTarget(args);
  const matcher = automationId ? `#${automationId}` : (name || "").trim();
  if (!matcher || matcher === "#") throw new SystemBridgeError("MISSING_TARGET", "Provide automationId or name of the control.", false);
  // Defense in depth: an element observed as a password field is refused before
  // any actuation is attempted; the PowerShell layer re-checks IsPassword on the
  // live element as the authoritative gate.
  if (password) throw new SystemBridgeError("PASSWORD_REFUSED", "Jarvis never types into password fields", false);
  const script = `${UIA_PREAMBLE}
$target = Find-UiaWindow
$el = Find-UiaElement $target ([string]$uia.matcher)
if (-not $el) { throw (New-Object System.Exception("ELEMENT_NOT_FOUND: '$([string]$uia.matcher)'")) }
$vp = $null
try { $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern) } catch {}
if (-not $vp) { throw (New-Object System.Exception("NOT_SETTABLE: element has no ValuePattern")) }
if ($vp.Current.IsPassword) { throw (New-Object System.Exception("PASSWORD_REFUSED: Jarvis never types into password fields")) }
$vp.SetValue([string]$uia.value)
@{ set = $true } | ConvertTo-Json -Compress`;
  try {
    return parseUiaOutput(await runUia(script, { title, matcher, value: args.value }, 20_000));
  } catch (err) {
    humanizeError(err);
  }
}
