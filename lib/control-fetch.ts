"use client";
import { normalizeSystemAction } from "./control-actions";
let controlCsrf = "";
export function setControlCsrf(value: string) { controlCsrf = value; }

/** Explicitly attached to device callers; never intercept global fetch. No automatic mutation retries. */
export async function controlFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const destination = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
  if (destination.origin !== window.location.origin) throw new Error("Device control requests must stay on this origin.");
  if (String(input) === "/api/system" && typeof init?.body === "string") {
    try { init = { ...init, body: JSON.stringify(normalizeSystemAction(JSON.parse(init.body))) }; } catch { /* Server reports invalid JSON. */ }
  }
  const headers = new Headers(init?.headers);
  if (controlCsrf) headers.set("x-control-csrf", controlCsrf);
  // Existing paired sessions also require their own CSRF token.
  const paired = document.cookie.split(";").map(s => s.trim()).find(s => s.startsWith("agentic_csrf="));
  if (paired) headers.set("x-csrf-token", decodeURIComponent(paired.slice("agentic_csrf=".length)));
  const response = await fetch(input, { ...init, headers });
  if (response.status !== 409 || !controlCsrf) return response;
  const result = await response.clone().json().catch(() => null);
  if (result?.code !== "ACTION_CONFIRMATION_REQUIRED" || !result.digest) return response;
  const details = typeof init?.body === "string" ? init.body : "";
  if (!details || details.length > 4000) return Response.json({ ok: false, error: "The action is too large to review safely here. Shorten it before requesting approval." }, { status: 409 });
  if (!window.confirm(`Confirm one device action: ${result.action}\nEndpoint: ${destination.pathname}\n\nExact request:\n${details}\n\nThis can affect the active application, including sending messages or deleting data. Verify the target first. This approval expires in one minute and is used once.`)) return response;
  const approvalHeaders = new Headers(headers);
  approvalHeaders.set("Content-Type", "application/json");
  const approved = await fetch("/api/control/session", { method: "POST", headers: approvalHeaders, body: JSON.stringify({ action: "approve", digest: result.digest, confirmed: true }) });
  if (!approved.ok) return approved;
  // This is the first execution attempt: the initial 409 did not actuate anything.
  return fetch(input, { ...init, headers });
}
