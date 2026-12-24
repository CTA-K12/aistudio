/** @jest-environment node */
const settings = new Map<string, string>();
const mockGet = jest.fn(async (key: string) => settings.get(key) ?? null);
jest.mock("@/lib/db/drizzle/settings", () => ({
  getSettingValue: (key: string) => mockGet(key),
}));

import { personalDataFileRefusal } from "../file-personal-data-check";

const FORM = "Student: Sample Student  SSID: 1234567890  DOB: 4/12/2014";

describe("personalDataFileRefusal (fork)", () => {
  const saved = process.env.SAFETY_FILE_PII_BLOCK;
  beforeEach(() => {
    settings.clear();
    delete process.env.SAFETY_FILE_PII_BLOCK;
  });
  afterAll(() => {
    if (saved === undefined) delete process.env.SAFETY_FILE_PII_BLOCK;
    else process.env.SAFETY_FILE_PII_BLOCK = saved;
  });

  it("is on by default, and names what it found but not the value", async () => {
    const refusal = await personalDataFileRefusal(FORM);
    expect(refusal).toContain("a date of birth and a student ID number");
    expect(refusal).not.toContain("1234567890");
  });

  it("refuses a Social Security number", async () => {
    expect(await personalDataFileRefusal("SSN 219-09-9999")).toContain("Social Security");
  });

  it("allows contact lists", async () => {
    const text = "a@example.org, b@example.org, 503-555-0100, 503-555-0101";
    expect(await personalDataFileRefusal(text)).toBeNull();
  });

  it("follows its own switch, not the message check's", async () => {
    settings.set("SAFETY_PII_BLOCK", "false");
    expect(await personalDataFileRefusal(FORM)).not.toBeNull();
    settings.set("SAFETY_FILE_PII_BLOCK", "false");
    expect(await personalDataFileRefusal(FORM)).toBeNull();
  });

  it("lets a saved switch override the environment", async () => {
    process.env.SAFETY_FILE_PII_BLOCK = "false";
    expect(await personalDataFileRefusal(FORM)).toBeNull();
    settings.set("SAFETY_FILE_PII_BLOCK", "true");
    expect(await personalDataFileRefusal(FORM)).not.toBeNull();
  });

  it("does not let a file through when the switch can't be read", async () => {
    mockGet.mockRejectedValueOnce(new Error("database down"));
    await expect(personalDataFileRefusal(FORM)).rejects.toThrow("database down");
  });
});
