/**
 * The personal-identifier gate with its admin settings applied (fork: MESD).
 * Local regex only: nothing leaves the server.
 */
import {
  findBlockingPersonalData,
  studentIdPattern,
  type BlockingPersonalDataKind,
} from "./local-pii-gate";
import { getSafetyToggles, getStudentIdPatternSetting } from "./safety-toggles";

/** Kinds of identifiers that stop `text`; empty when the gate is off. */
export async function checkPersonalData(
  text: string,
  documentTexts: readonly string[] = [],
): Promise<BlockingPersonalDataKind[]> {
  if (!(await getSafetyToggles()).piiGate) return [];
  return findBlockingPersonalData(text, {
    studentId: studentIdPattern((await getStudentIdPatternSetting()) ?? undefined),
    documentTexts,
  });
}
