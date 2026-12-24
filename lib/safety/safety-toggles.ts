/**
 * On/off switches for the fork's input checks (fork: MESD).
 *
 * Each switch is a row in the settings table, set from Admin → Settings →
 * Content safety. Until an admin flips one, the row does not exist and the
 * environment variable of the same name is the default (getSetting falls back
 * to it). Values are cached for up to five minutes per pod; saving a setting
 * clears the cache on the pod that served the save. The file check is on when
 * neither is set, and the content worker reads its switch uncached.
 */

import { getSetting } from "@/lib/settings-manager";

import {
  SAFETY_TOGGLE_KEYS,
  STUDENT_ID_PATTERN_KEY,
  fileCheckIsOn,
  type SafetyToggles,
} from "./safety-toggle-keys";

export { SAFETY_TOGGLE_KEYS, STUDENT_ID_PATTERN_KEY, type SafetyToggles };

export async function getSafetyToggles(): Promise<SafetyToggles> {
  const [piiGate, moderation, fileCheck] = await Promise.all([
    getSetting(SAFETY_TOGGLE_KEYS.piiGate),
    getSetting(SAFETY_TOGGLE_KEYS.moderation),
    getSetting(SAFETY_TOGGLE_KEYS.fileCheck),
  ]);
  return {
    piiGate: piiGate === "true",
    moderation: moderation === "true",
    fileCheck: fileCheckIsOn(fileCheck),
  };
}

export async function getStudentIdPatternSetting(): Promise<string | null> {
  return getSetting(STUDENT_ID_PATTERN_KEY);
}
