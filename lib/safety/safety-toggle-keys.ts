/**
 * Setting keys for the fork's input-check switches (fork: MESD). Constants
 * only, so client components can import them. Reading them: safety-toggles.ts.
 */

export const SAFETY_TOGGLE_KEYS = {
  /** The local personal-identifier gate (lib/safety/local-pii-gate.ts). */
  piiGate: "SAFETY_PII_BLOCK",
  /** OpenAI moderation (lib/safety/openai-moderation.ts). */
  moderation: "SAFETY_OPENAI_MODERATION",
} as const;

export const SAFETY_SETTINGS_CATEGORY = "content_safety";

/** Optional extra pattern for district-local student numbers. */
export const STUDENT_ID_PATTERN_KEY = "SAFETY_STUDENT_ID_PATTERN";

export interface SafetyToggles {
  piiGate: boolean;
  moderation: boolean;
}
