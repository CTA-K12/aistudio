/**
 * Local personal-identifier gate (fork: MESD).
 *
 * Runs on the server before ANY text leaves for an AI vendor (the routing
 * judge, the answer model, OpenAI moderation). Pure regex: text in, kinds out.
 * It costs well under a millisecond per message and needs no service.
 *
 * What it blocks, and why these thresholds:
 *  - A Social Security number: one is enough.
 *  - A student ID. Oregon's state ID (SSID) is a 10-digit number. A labeled
 *    one ("SSID: 1234567890", "student ID 48213") is enough; unlabeled, two or
 *    more different 10-digit numbers count (a roster column). One bare 10-digit
 *    number is allowed: it is as likely a phone number written without
 *    separators. SAFETY_STUDENT_ID_PATTERN can add a district's own format.
 *    The shared pattern file's student number is Peninsula's: ignored here.
 *  - A labeled date of birth ("DOB: 4/12/2014", "born on May 3, 2015"). A bare
 *    date is everywhere in school work, so only a labeled one counts.
 *  - Two or more DIFFERENT email addresses, or two or more different phone
 *    numbers: a contact list. One is allowed, because staff routinely include
 *    their own signature or the school's number. These are the shared pattern
 *    file's public-file thresholds (personal-data-patterns.json).
 *    This rule covers what people type, not documents they add: contracts,
 *    letters and handbooks routinely list several contacts (decided 2026-12-23).
 *    Every other rule covers documents too.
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

// A student-ID label, then 5-10 digits: "SSID: 1234567890", "student # 48213",
// "state student ID is 1234567890", "stu id 48213".
// Two flat regexes (no nested quantifiers): a label, then what follows it.
// Whitespace is collapsed to single spaces first.
const STUDENT_ID_LABEL =
  /\b(?:ssid|state student id|state id|student id|student number|student no|student #|stu ?id)/gi;
const ID_AFTER_LABEL = /^[\s:=#.-]*(?:is |was |of )?[\s:=#.-]*(?:number|no)?[\s:=#.-]*\d{5,10}\b/i;
const BARE_TEN_DIGITS = /(?<![\d-])\d{10}(?![\d-])/g;

function hasLabeledStudentId(text: string): boolean {
  const flat = text.replace(/\s+/g, " ");
  for (const match of flat.matchAll(STUDENT_ID_LABEL)) {
    const after = flat.slice(match.index + match[0].length, match.index + match[0].length + 32);
    if (ID_AFTER_LABEL.test(after)) return true;
  }
  return false;
}

/** A labeled student ID, or two or more different 10-digit numbers. */
export function hasOregonStudentId(text: string): boolean {
  if (hasLabeledStudentId(text)) return true;
  const distinct = new Set(text.match(BARE_TEN_DIGITS) ?? []);
  return distinct.size >= 2;
}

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

// Shorter than any email address or phone number. Removing a very short document
// text ("@", "503") could break up an address the person typed.
const MIN_DOCUMENT_TEXT = 6;

function withoutDocuments(text: string, documentTexts: readonly string[]): string {
  return [...documentTexts]
    .filter((document) => document.length >= MIN_DOCUMENT_TEXT)
    .sort((a, b) => b.length - a.length)
    .reduce((rest, document) => rest.split(document).join("\n"), text);
}

/**
 * Kinds of personal identifiers in `text` that block sending it, sorted.
 * `documentTexts` are the exact parts of `text` that came from a document;
 * email addresses and phone numbers in them do not count.
 */
export function findBlockingPersonalData(
  text: string,
  options: { studentId?: RegExp | null; documentTexts?: readonly string[] } = {},
): BlockingPersonalDataKind[] {
  const found = new Set<BlockingPersonalDataKind>();
  // "psd-student-id" is Peninsula's number format: ignored here.
  if (detectPersonalDataKinds(text).includes("ssn")) found.add("ssn");
  const typed = detectPersonalDataKinds(withoutDocuments(text, options.documentTexts ?? []));
  if (typed.includes("email")) found.add("email-list");
  if (typed.includes("us-phone")) found.add("phone-list");
  if (hasOregonStudentId(text)) found.add("student-id");
  const studentId = options.studentId === undefined ? studentIdPattern() : options.studentId;
  if (studentId?.test(text)) found.add("student-id");
  if (LABELED_DOB.test(text)) found.add("date-of-birth");
  return [...found].sort();
}

/** What was found, in words: "a date of birth and a student ID number". */
export function describePersonalData(kinds: BlockingPersonalDataKind[]): string {
  const labels = kinds.map((kind) => KIND_LABELS[kind]);
  return labels.length <= 1
    ? labels.join("")
    : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/** The message shown to the person whose message was stopped. */
export function personalDataBlockedMessage(kinds: BlockingPersonalDataKind[]): string {
  return (
    `Not sent: this looks like it contains ${describePersonalData(kinds)}. ` +
    "AI Studio doesn't send personal identifiers to AI vendors. " +
    "Remove them or replace them with a placeholder such as [Student A], then send again."
  );
}
