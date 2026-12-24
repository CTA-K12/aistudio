/**
 * Setting keys for the fork's input-check switches (fork: MESD). Constants
 * only, so client components can import them. Reading them: safety-toggles.ts.
 */

export const SAFETY_TOGGLE_KEYS = {
  /** The local personal-identifier gate (lib/safety/local-pii-gate.ts). */
  piiGate: "SAFETY_PII_BLOCK",
  /** OpenAI moderation (lib/safety/openai-moderation.ts). */
  moderation: "SAFETY_OPENAI_MODERATION",
  /** The identifier check on files (lib/safety/file-personal-data-check.ts). */
  fileCheck: "SAFETY_FILE_PII_BLOCK",
} as const;

export const SAFETY_SETTINGS_CATEGORY = "content_safety";

/** Optional extra pattern for district-local student numbers. */
export const STUDENT_ID_PATTERN_KEY = "SAFETY_STUDENT_ID_PATTERN";

export interface SafetyToggles {
  piiGate: boolean;
  moderation: boolean;
  fileCheck: boolean;
}

/** The file check is on unless someone turned it off, also when nothing is set. */
export function fileCheckIsOn(value: string | null | undefined): boolean {
  return value?.trim().toLowerCase() !== "false";
}
