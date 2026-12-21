/**
 * @jest-environment node
 *
 * AI_PROVIDERS: an optional per-deployment allow-list of AI providers. Unset
 * keeps upstream's behavior (everything enabled); set, it hides other
 * providers from the model admin and makes the factory refuse them.
 */

const getAnthropicMock = jest.fn<Promise<string | null>, []>()

jest.mock("@/lib/settings-manager", () => ({
  Settings: {
    getAnthropic: () => getAnthropicMock(),
    getGoogleAI: jest.fn(),
    getOpenAI: jest.fn(),
    getBedrock: jest.fn(),
    getAzureOpenAI: jest.fn(),
    getLatimer: jest.fn(),
  },
}));

import { isProviderEnabled, providerAllowList } from "@/lib/ai/enabled-providers";
import { createProviderModel } from "@/lib/ai/provider-factory";
import {
  enabledProviderOptions,
  providerOptionsFor,
} from "@/app/(protected)/admin/models/_lib/provider-options";

const original = process.env.AI_PROVIDERS;

afterEach(() => {
  if (original === undefined) delete process.env.AI_PROVIDERS;
  else process.env.AI_PROVIDERS = original;
  getAnthropicMock.mockReset();
});

describe("providerAllowList", () => {
  it("is null (everything enabled) when unset or blank", () => {
    expect(providerAllowList(undefined)).toBeNull();
    expect(providerAllowList(" , ")).toBeNull();
  });

  it("splits, trims and lower-cases", () => {
    expect(providerAllowList(" Anthropic,OPENAI , google,")).toEqual(
      new Set(["anthropic", "openai", "google"])
    );
  });
});

describe("isProviderEnabled", () => {
  it("allows everything without a list", () => {
    expect(isProviderEnabled("amazon-bedrock", null)).toBe(true);
  });

  it("allows only listed providers, case-insensitively", () => {
    const list = providerAllowList("anthropic,openai,google");
    expect(isProviderEnabled("Anthropic", list)).toBe(true);
    expect(isProviderEnabled("amazon-bedrock", list)).toBe(false);
    expect(isProviderEnabled("google-vertex", list)).toBe(false);
  });
});

describe("createProviderModel", () => {
  it("refuses a provider left out of AI_PROVIDERS before reading any credential", async () => {
    process.env.AI_PROVIDERS = "anthropic,openai,google";
    await expect(
      createProviderModel("amazon-bedrock", "us.anthropic.claude-sonnet-4-5-20250929-v1:0")
    ).rejects.toThrow('AI provider "amazon-bedrock" is not enabled in this deployment');
  });

  it("still builds a listed provider", async () => {
    process.env.AI_PROVIDERS = "anthropic";
    getAnthropicMock.mockResolvedValue("sk-ant-test");
    await expect(createProviderModel("anthropic", "claude-haiku-5-5")).resolves.toBeDefined();
  });
});

describe("model admin provider options", () => {
  it("lists every provider without AI_PROVIDERS", () => {
    delete process.env.AI_PROVIDERS;
    expect(enabledProviderOptions().map((o) => o.value)).toContain("amazon-bedrock");
  });

  it("lists only enabled providers with AI_PROVIDERS", () => {
    process.env.AI_PROVIDERS = "anthropic,openai,google";
    expect(enabledProviderOptions().map((o) => o.value)).toEqual(["openai", "anthropic", "google"]);
  });

  it("keeps a disabled provider visible on a row that still uses it", () => {
    const options = [{ value: "anthropic", label: "Anthropic" }];
    expect(providerOptionsFor(options, "anthropic")).toBe(options);
    expect(providerOptionsFor(options, "amazon-bedrock")).toEqual([
      ...options,
      { value: "amazon-bedrock", label: "amazon-bedrock (not enabled)" },
    ]);
  });
});
