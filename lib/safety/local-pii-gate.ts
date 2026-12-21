/**
 * Local personal-identifier gate (fork: MESD).
 *
 * Runs on the server before ANY text leaves for an AI vendor (the routing
 * judge, the answer model, OpenAI moderation). Pure regex: text in, kinds out.
 * It costs well under a millisecond per message and needs no service.
 *
 * What it blocks, and why these thresholds:
 *  - A Social Security number: one is enough.
 *  - A student ID: one is enough. Off until a pattern is configured
 *    (SAFETY_STUDENT_ID_PATTERN): the shared pattern file's student number is
 *    Peninsula's format, not MESD's or its districts'.
 *  - A labeled date of birth ("DOB: 4/12/2014", "born on May 3, 2015"). A bare
 *    date is everywhere in school work, so only a labeled one counts.
 *  - Two or more DIFFERENT email addresses, or two or more different phone
 *    numbers: a contact list. One is allowed, because staff routinely include
 *    their own signature or the school's number. These are the shared pattern
 *    file's public-file thresholds (personal-data-patterns.json).
 *
 * What it does NOT catch: names, addresses, free-text descriptions of a
 * student. Those need a named-entity model (Microsoft Presidio, see
 * docs/guides/content-safety.md) and would warn rather than block.
 *
 * Never returns or logs the matched values, only their kinds.
 */

import { detectPersonalDataKinds } from "@/lib/safety/personal-data-scan";

export type BlockingPersonalDataKind =
  | "ssn"
  | "student-id"
  | "date-of-birth"
  | "email-list"
  | "phone-list";

const KIND_LABELS: Record<BlockingPersonalDataKind, string> = {
  ssn: "a Social Security number",
  "student-id": "a student ID number",
  "date-of-birth": "a date of birth",
  "email-list": "several email addresses",
  "phone-list": "several phone numbers",
};

const MONTH = "(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
const DATE =
  "(?:\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}" + // 4/12/2014, 04-12-14
  "|\\d{4}-\\d{1,2}-\\d{1,2}" + //               2014-04-12
  `|${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}` + // April 12, 2014
  `|\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH},?\\s+\\d{4})`; // 12 April 2014
const LABELED_DOB = new RegExp(
  `\\b(?:dob|d\\.o\\.b\\.?|date\\s+of\\s+birth|birth\\s?date|birthday|born(?:\\s+on)?)\\s*[:=-]?\\s*${DATE}`,
  "i",
);

/**
 * The configured student-ID pattern, or null. A pattern that does not compile
 * is treated as unset (and reported by `studentIdPatternError`) rather than
 * taking the whole safety check down with it.
 */
export function studentIdPattern(
  raw: string | undefined = process.env.SAFETY_STUDENT_ID_PATTERN,
): RegExp | null {
  if (!raw?.trim()) return null;
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp -- operator-set pattern (SAFETY_STUDENT_ID_PATTERN), not user input
    return new RegExp(raw.trim(), "i");
  } catch {
    return null;
  }
}

export function studentIdPatternError(
  raw: string | undefined = process.env.SAFETY_STUDENT_ID_PATTERN,
): string | null {
  if (!raw?.trim()) return null;
  try {
    // eslint-disable-next-line security/detect-non-literal-regexp -- operator-set pattern, compiled only to validate it
    new RegExp(raw.trim(), "i");
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Kinds of personal identifiers in `text` that block sending it, sorted. */
export function findBlockingPersonalData(
  text: string,
  options: { studentId?: RegExp | null } = {},
): BlockingPersonalDataKind[] {
  const found = new Set<BlockingPersonalDataKind>();
  for (const kind of detectPersonalDataKinds(text)) {
    if (kind === "ssn") found.add("ssn");
    else if (kind === "email") found.add("email-list");
    else if (kind === "us-phone") found.add("phone-list");
    // "psd-student-id" is Peninsula's number format: ignored here.
  }
  const studentId = options.studentId === undefined ? studentIdPattern() : options.studentId;
  if (studentId?.test(text)) found.add("student-id");
  if (LABELED_DOB.test(text)) found.add("date-of-birth");
  return [...found].sort();
}

/** The message shown to the person whose message was stopped. */
export function personalDataBlockedMessage(kinds: BlockingPersonalDataKind[]): string {
  const labels = kinds.map((kind) => KIND_LABELS[kind]);
  const list =
    labels.length <= 1
      ? labels.join("")
      : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  return (
    `Not sent: this looks like it contains ${list}. ` +
    "AI Studio doesn't send personal identifiers to AI vendors. " +
    "Remove them or replace them with a placeholder such as [Student A], then send again."
  );
}
