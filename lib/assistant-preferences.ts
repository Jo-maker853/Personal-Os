export type AssistantPreferences = { focus: boolean; language: string; context: string; autoSendVoice: boolean };
export const defaultAssistantPreferences: AssistantPreferences = { focus: false, language: "en-US", context: "", autoSendVoice: false };
export function normalizeAssistantPreferences(value: unknown): AssistantPreferences {
  const v = (value && typeof value === "object" ? value : {}) as Partial<AssistantPreferences>;
  return { focus: v.focus === true, language: ["en-US", "en-GB", "ur-PK"].includes(v.language || "") ? v.language! : "en-US", context: typeof v.context === "string" ? v.context.slice(0, 1500) : "", autoSendVoice: v.autoSendVoice === true };
}
