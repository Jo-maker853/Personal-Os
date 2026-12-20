/** Legacy UI names translated into the existing server catalog. Units are 0–1000. */
export function normalizeSystemAction(body: Record<string, unknown>) {
  if (body.action === "take_screenshot") return { ...body, action: "screenshot" };
  if (body.action === "send_keys") return { action: "type_text", text: body.text };
  if (body.action === "hotkey") return { action: "press_hotkey", combo: body.hotkey === "alt_tab" ? "Alt+Tab" : body.hotkey };
  if (body.action === "takeover_input" && body.takeover_action === "keypress") return { action: "press_hotkey", combo: body.key };
  return body;
}
export function browserPlatform(userAgent: string) {
  if (/Android/i.test(userAgent)) return "Android";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "iOS / iPadOS";
  if (/Windows/i.test(userAgent)) return "Windows";
  if (/Mac/i.test(userAgent)) return "macOS / iPadOS";
  if (/Linux/i.test(userAgent)) return "Linux";
  return "Unknown browser platform";
}
