/**
 * @jest-environment node
 *
 * Claude through Anthropic's own API (provider `anthropic`): the model factory
 * and the streaming adapter both build a client from the ANTHROPIC_API_KEY
 * setting, fail with a configuration error when it is missing, and the adapter
 * shares Bedrock-Claude's capability table without its Bedrock-only pieces.
 *
 * Uses the global `jest` (not @jest/globals) so jest.mock hoisting works.
 */

const createAnthropicMock = jest.fn((_opts: unknown) =>
  (modelId: string) => ({ modelId, provider: "anthropic.messages" })
);

jest.mock("@ai-sdk/anthropic", () => ({
  createAnthropic: (opts: unknown) => createAnthropicMock(opts),
}));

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

import { createProviderModel, isSupportedProvider } from "@/lib/ai/provider-factory";
import { getProviderAdapter } from "@/lib/streaming/provider-adapters";
import { VALID_PROVIDERS } from "@/lib/constants/providers";

beforeEach(() => {
  createAnthropicMock.mockClear();
  getAnthropicMock.mockReset();
});

describe("createProviderModel('anthropic')", () => {
  it("builds a client from the configured key", async () => {
    getAnthropicMock.mockResolvedValue(" sk-ant-test ");
    const model = await createProviderModel("anthropic", "claude-sonnet-4-5");
    expect(createAnthropicMock).toHaveBeenCalledWith({ apiKey: "sk-ant-test" });
    expect(model).toEqual({ modelId: "claude-sonnet-4-5", provider: "anthropic.messages" });
  });

  it("throws a configuration error when no key is set", async () => {
    getAnthropicMock.mockResolvedValue(null);
    await expect(createProviderModel("anthropic", "claude-sonnet-4-5")).rejects.toThrow(
      /Anthropic API key not configured/
    );
    expect(createAnthropicMock).not.toHaveBeenCalled();
  });

  it("is a supported, valid provider", () => {
    expect(isSupportedProvider("anthropic")).toBe(true);
    expect(VALID_PROVIDERS).toContain("anthropic");
  });
});

describe("AnthropicAdapter", () => {
  it("is registered and builds its model from the Anthropic client", async () => {
    getAnthropicMock.mockResolvedValue("sk-ant-test");
    const adapter = await getProviderAdapter("anthropic");
    const model = await adapter.createModel("claude-opus-4-6");
    expect(createAnthropicMock).toHaveBeenCalledWith({ apiKey: "sk-ant-test" });
    expect(model).toEqual({ modelId: "claude-opus-4-6", provider: "anthropic.messages" });
  });

  it("supports Anthropic model IDs but not Bedrock-prefixed or Bedrock GPT IDs", async () => {
    const adapter = await getProviderAdapter("anthropic");
    expect(adapter.supportsModel("claude-sonnet-4-5")).toBe(true);
    expect(adapter.supportsModel("us.anthropic.claude-sonnet-4-5")).toBe(false);
    expect(adapter.supportsModel("us.openai.gpt-5-5")).toBe(false);
  });

  it("shares Bedrock-Claude's capability table", async () => {
    const anthropic = await getProviderAdapter("anthropic");
    const bedrock = await getProviderAdapter("amazon-bedrock");
    expect(anthropic.getCapabilities("claude-sonnet-4-5")).toEqual(
      bedrock.getCapabilities("claude-sonnet-4-5")
    );
    // Not the 30s default: family-first IDs get the long-answer timeout.
    expect(anthropic.getCapabilities("claude-sonnet-4-5").maxTimeoutMs).toBe(180000);
  });

  it("never sends ClaudeAdapter's non-API `anthropic` options block", async () => {
    const adapter = await getProviderAdapter("anthropic");
    const options = adapter.getProviderOptions("claude-4-opus", { thinkingBudget: 4000 });
    expect(options).not.toHaveProperty("anthropic");
  });
});
