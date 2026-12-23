const evaluateInput = jest.fn();
const evaluateOutput = jest.fn();
const guardrailsService = {
  isEnabled: jest.fn(() => true),
  evaluateInput,
  evaluateOutput,
  getConfig: jest.fn(() => ({ guardrailId: "guardrail-1" })),
};

jest.mock("../bedrock-guardrails-service", () => ({
  BedrockGuardrailsService: jest.fn(),
  getBedrockGuardrailsService: () => guardrailsService,
}));

const moderateText = jest.fn();
jest.mock("../openai-moderation", () => ({
  moderateText: (...args: unknown[]) => moderateText(...args),
}));

// The switches are settings rows with env fallback; here, env only.
const studentIdPatternSetting = jest.fn(async (): Promise<string | null> => null);
jest.mock("../safety-toggles", () => ({
  getSafetyToggles: async () => ({
    piiGate: process.env.SAFETY_PII_BLOCK === "true",
    moderation: process.env.SAFETY_OPENAI_MODERATION === "true",
  }),
  getStudentIdPatternSetting: () => studentIdPatternSetting(),
}));

import { ContentSafetyService } from "../content-safety-service";

// eslint-disable-next-line max-lines-per-function -- one suite: upstream guardrail cases plus the fork's gate cases
describe("ContentSafetyService", () => {
  let service: ContentSafetyService;

  beforeEach(() => {
    jest.clearAllMocks();
    guardrailsService.isEnabled.mockReturnValue(true);
    evaluateInput.mockResolvedValue({
      allowed: true,
      processedContent: "ignored guardrail rewrite",
    });
    evaluateOutput.mockResolvedValue({
      allowed: true,
      processedContent: "ignored guardrail rewrite",
    });
    service = new ContentSafetyService({
      region: "us-west-2",
      guardrailId: "guardrail-1",
    });
  });

  it("passes a person's name through byte-identical on input", async () => {
    const content = "Write a greeting for Johnny Smith.";
    const result = await service.processInput(content, "session-123");

    expect(result).toMatchObject({
      allowed: true,
      processedContent: content,
      contentModified: false,
    });
    expect(evaluateInput).toHaveBeenCalledWith(content, "session-123");
  });

  it("passes output through byte-identical when guardrails allow it", async () => {
    const content = "Hello, Johnny Smith!";
    const result = await service.processOutput(
      content,
      "gpt-5",
      "openai",
      "session-123",
    );

    expect(result).toMatchObject({
      allowed: true,
      processedContent: content,
      contentModified: false,
    });
  });

  it("preserves the input guardrail block contract", async () => {
    evaluateInput.mockResolvedValue({
      allowed: false,
      processedContent: "",
      blockedReason: "HATE",
      blockedMessage: "Blocked input",
      blockedCategories: ["HATE"],
    });

    await expect(service.processInput("blocked", "session-123")).resolves.toMatchObject({
      allowed: false,
      blockedMessage: "Blocked input",
      blockedCategories: ["HATE"],
      contentModified: false,
    });
  });

  it("preserves the output guardrail block contract", async () => {
    evaluateOutput.mockResolvedValue({
      allowed: false,
      processedContent: "",
      blockedReason: "HATE",
      blockedMessage: "Blocked output",
      blockedCategories: ["HATE"],
    });

    await expect(
      service.processOutput("blocked", "gpt-5", "openai", "session-123"),
    ).resolves.toMatchObject({
      allowed: false,
      blockedMessage: "Blocked output",
      blockedCategories: ["HATE"],
      contentModified: false,
    });
  });

  it("reports guardrails-only status", () => {
    expect(service.getStatus()).toEqual({
      guardrailsEnabled: true,
      guardrailsConfig: { guardrailId: "guardrail-1" },
    });
  });

  describe("local personal-identifier gate and moderation (fork)", () => {
    const saved = {
      pii: process.env.SAFETY_PII_BLOCK,
      moderation: process.env.SAFETY_OPENAI_MODERATION,
    };
    afterEach(() => {
      for (const [name, value] of [
        ["SAFETY_PII_BLOCK", saved.pii],
        ["SAFETY_OPENAI_MODERATION", saved.moderation],
      ] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    });

    it("is enabled by either check without Bedrock", async () => {
      guardrailsService.isEnabled.mockReturnValue(false);
      delete process.env.SAFETY_PII_BLOCK;
      delete process.env.SAFETY_OPENAI_MODERATION;
      await expect(service.isEnabled()).resolves.toBe(false);
      process.env.SAFETY_PII_BLOCK = "true";
      await expect(service.isEnabled()).resolves.toBe(true);
      delete process.env.SAFETY_PII_BLOCK;
      process.env.SAFETY_OPENAI_MODERATION = "true";
      await expect(service.isEnabled()).resolves.toBe(true);
    });

    it("stops an Oregon SSID, and a district number from the pattern setting", async () => {
      process.env.SAFETY_PII_BLOCK = "true";
      const ssid = await service.processInput("SSID: 1234567890 needs a plan", "s");
      expect(ssid.allowed).toBe(false);
      expect(ssid.blockedMessage).toContain("student ID");

      studentIdPatternSetting.mockResolvedValueOnce("\\bMESD-\\d{6}\\b");
      const local = await service.processInput("see MESD-482133", "s");
      expect(local.allowed).toBe(false);
    });

    it("allows a contact list in a document, not in typed text", async () => {
      process.env.SAFETY_PII_BLOCK = "true";
      const text = "a@x.org and b@x.org";
      const typed = await service.processInput(text, "s");
      expect(typed.allowed).toBe(false);
      const document = await service.processInput(text, "s", { documentTexts: [text] });
      expect(document.allowed).toBe(true);
    });

    it("skips both checks when an admin turns them off", async () => {
      process.env.SAFETY_PII_BLOCK = "false";
      process.env.SAFETY_OPENAI_MODERATION = "false";
      guardrailsService.isEnabled.mockReturnValue(false);
      const result = await service.processInput("SSN 123-45-6789", "s");
      expect(result.allowed).toBe(true);
      expect(moderateText).not.toHaveBeenCalled();
    });

    it("stops an identifier locally before moderation or Bedrock see it", async () => {
      process.env.SAFETY_PII_BLOCK = "true";
      process.env.SAFETY_OPENAI_MODERATION = "true";
      const result = await service.processInput("SSN 123-45-6789", "session-123");
      expect(result).toMatchObject({
        allowed: false,
        blockedReason: "personal_data",
        blockedCategories: ["Personal information"],
      });
      expect(result.blockedMessage).toMatch(/^Not sent: .*Social Security number/);
      expect(result.blockedMessage).not.toContain("123-45-6789");
      expect(moderateText).not.toHaveBeenCalled();
      expect(evaluateInput).not.toHaveBeenCalled();
    });

    it("blocks on moderation, then skips Bedrock", async () => {
      process.env.SAFETY_OPENAI_MODERATION = "true";
      moderateText.mockResolvedValue({
        allowed: false,
        blockedCategories: ["illicit/violent"],
        flaggedCategories: ["illicit/violent"],
        degraded: false,
      });
      await expect(service.processInput("bad", "session-123")).resolves.toMatchObject({
        allowed: false,
        blockedReason: "moderation",
        blockedCategories: ["illicit/violent"],
      });
      expect(evaluateInput).not.toHaveBeenCalled();
    });

    it("passes clean text through every check unchanged", async () => {
      process.env.SAFETY_PII_BLOCK = "true";
      process.env.SAFETY_OPENAI_MODERATION = "true";
      moderateText.mockResolvedValue({
        allowed: true,
        blockedCategories: [],
        flaggedCategories: [],
        degraded: false,
      });
      const content = "Draft a welcome letter for Johnny Smith's family.";
      await expect(service.processInput(content, "session-123")).resolves.toMatchObject({
        allowed: true,
        processedContent: content,
      });
      expect(moderateText).toHaveBeenCalledWith(content);
      expect(evaluateInput).toHaveBeenCalledWith(content, "session-123");
    });
  });
});
