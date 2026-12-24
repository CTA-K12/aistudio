/**
 * The personal-identifier check on files (fork: MESD).
 *
 * Runs in the content worker on a file's extracted text, before any of it is
 * stored as searchable chunks or sent to the embedding vendor. It has its own
 * switch (Admin → Settings → Content safety) and the same rules as documents in
 * a chat: SSNs, student IDs and labeled dates of birth; contact lists are fine.
 *
 * The settings are read straight from the database for every file, so a changed
 * switch counts at once, and a database error fails the attempt (it is retried)
 * rather than letting the file through.
 */
import { getSettingValue } from "@/lib/db/drizzle/settings";
import {
  describePersonalData,
  findBlockingPersonalData,
  studentIdPattern,
} from "./local-pii-gate";
import {
  SAFETY_TOGGLE_KEYS,
  STUDENT_ID_PATTERN_KEY,
  fileCheckIsOn,
} from "./safety-toggle-keys";

/** Why this file must not be indexed, or null when it may be. */
export async function personalDataFileRefusal(text: string): Promise<string | null> {
  const key = SAFETY_TOGGLE_KEYS.fileCheck;
  if (!fileCheckIsOn((await getSettingValue(key)) ?? process.env[key])) return null;
  const pattern = (await getSettingValue(STUDENT_ID_PATTERN_KEY)) ?? undefined;
  const kinds = findBlockingPersonalData(text, {
    studentId: studentIdPattern(pattern),
    documentTexts: [text],
  });
  if (kinds.length === 0) return null;
  return (
    `Not added: this file looks like it contains ${describePersonalData(kinds)}. ` +
    "Its text was not sent to an AI vendor. Remove the identifiers and upload it again."
  );
}
