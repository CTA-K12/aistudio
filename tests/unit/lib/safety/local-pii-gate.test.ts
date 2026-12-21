/** @jest-environment node */

import {
  findBlockingPersonalData,
  personalDataBlockedMessage,
  studentIdPattern,
  studentIdPatternError,
} from "@/lib/safety/local-pii-gate"

const none = { studentId: null }

describe("findBlockingPersonalData", () => {
  it("passes ordinary staff questions", () => {
    for (const text of [
      "Write a parent letter about the field trip on 5/12/2026.",
      "Summarize the IEP meeting notes for Johnny without his last name.",
      "Our budget is 2,450,000 for the 2026-27 school year.",
      "Call me at 503-555-0142 if you have questions.",
      "Email jsmith@mesd.k12.or.us with the draft.",
    ]) {
      expect(findBlockingPersonalData(text, none)).toEqual([])
    }
  })

  it("blocks a Social Security number", () => {
    expect(findBlockingPersonalData("Her SSN is 123-45-6789.", none)).toEqual(["ssn"])
  })

  it("blocks contact lists, not a single contact", () => {
    expect(
      findBlockingPersonalData("a@x.org, b@x.org and c@x.org", none),
    ).toEqual(["email-list"])
    expect(
      findBlockingPersonalData("Mom 503-555-0100, Dad (503) 555-0199", none),
    ).toEqual(["phone-list"])
    // The same number twice is still one number.
    expect(
      findBlockingPersonalData("503-555-0100 or 503.555.0100", none),
    ).toEqual([])
  })

  it("blocks a labeled date of birth but not a bare date", () => {
    for (const text of [
      "DOB: 4/12/2014",
      "D.O.B. 2014-04-12",
      "date of birth April 12, 2014",
      "She was born on 12 April 2014.",
      "birthdate=04-12-14",
    ]) {
      expect(findBlockingPersonalData(text, none)).toEqual(["date-of-birth"])
    }
    expect(findBlockingPersonalData("The meeting is April 12, 2014.", none)).toEqual([])
  })

  it("ignores Peninsula's student-number format", () => {
    expect(findBlockingPersonalData("Student 2215242 was absent.", none)).toEqual([])
  })

  it("blocks student IDs only with a configured pattern", () => {
    const pattern = studentIdPattern("\\bS\\d{6}\\b")
    expect(findBlockingPersonalData("Student S123456 was absent.", { studentId: pattern })).toEqual([
      "student-id",
    ])
    expect(findBlockingPersonalData("Student S123456 was absent.", none)).toEqual([])
  })

  it("reports several kinds together, sorted", () => {
    expect(
      findBlockingPersonalData("SSN 123-45-6789, DOB 1/2/2013", none),
    ).toEqual(["date-of-birth", "ssn"])
  })
})

describe("studentIdPattern", () => {
  it("treats unset and invalid patterns as off", () => {
    expect(studentIdPattern(undefined)).toBeNull()
    expect(studentIdPattern("  ")).toBeNull()
    expect(studentIdPattern("([")).toBeNull()
    expect(studentIdPatternError("([")).not.toBeNull()
    expect(studentIdPatternError("\\d{7}")).toBeNull()
  })
})

describe("personalDataBlockedMessage", () => {
  it("names what was found, never the value", () => {
    const message = personalDataBlockedMessage(["date-of-birth", "ssn"])
    expect(message).toMatch(/^Not sent: /)
    expect(message).toContain("a date of birth and a Social Security number")
  })
})
