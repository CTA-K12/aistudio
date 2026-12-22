/**
 * OpenAI embeddings for the 512-dimension graph and memory columns, and the
 * routing in graph-embeddings / memory-embeddings (fork: CTA).
 */
import { describe, it, expect, beforeEach } from "@jest/globals"

/* eslint-disable no-var */
var mockEmbed = jest.fn()
var mockEmbedding = jest.fn((modelId: string) => ({ modelId }))
var mockGetOpenAI = jest.fn()
var mockGetSetting = jest.fn()
var mockBedrockSend = jest.fn()
/* eslint-enable no-var */

jest.mock("ai", () => ({
  __esModule: true,
  embed: (...args: unknown[]) => mockEmbed(...args),
}))
jest.mock("@ai-sdk/openai", () => ({
  __esModule: true,
  createOpenAI: jest.fn(() => ({ embedding: mockEmbedding })),
}))
jest.mock("@/lib/settings-manager", () => ({
  __esModule: true,
  Settings: { getOpenAI: () => mockGetOpenAI() },
  getSetting: (...args: unknown[]) => mockGetSetting(...args),
}))
jest.mock("@aws-sdk/client-bedrock-runtime", () => ({
  __esModule: true,
  BedrockRuntimeClient: jest.fn(() => ({ send: mockBedrockSend })),
  InvokeModelCommand: jest.fn((input: unknown) => ({ input })),
}))
// jest.setup.js mocks the graph helper globally; test the real one.
jest.mock("@/lib/graph/graph-embeddings", () =>
  jest.requireActual("@/lib/graph/graph-embeddings")
)
jest.mock("@/lib/nexus/memory/memory-embeddings", () =>
  jest.requireActual("@/lib/nexus/memory/memory-embeddings")
)

import {
  generateOpenAIEmbedding,
  isBedrockEmbeddingModel,
} from "@/lib/ai/openai-embedding"
import { generateGraphEmbedding } from "@/lib/graph/graph-embeddings"
import { generateMemoryEmbedding } from "@/lib/nexus/memory/memory-embeddings"

const vectorOf = (length: number, value: number) =>
  Array.from({ length }, () => value)

beforeEach(() => {
  jest.clearAllMocks()
  mockGetOpenAI.mockResolvedValue("sk-test")
  mockGetSetting.mockResolvedValue(null)
})

describe("isBedrockEmbeddingModel", () => {
  it("recognises Bedrock model ids", () => {
    expect(isBedrockEmbeddingModel("amazon.titan-embed-text-v2:0")).toBe(true)
    expect(isBedrockEmbeddingModel("cohere.embed-v4:0")).toBe(true)
    expect(isBedrockEmbeddingModel("text-embedding-3-small")).toBe(false)
  })
})

describe("generateOpenAIEmbedding", () => {
  it("asks OpenAI for the column's dimensions and returns a unit vector", async () => {
    mockEmbed.mockResolvedValue({ embedding: vectorOf(512, 2) })
    const result = await generateOpenAIEmbedding("hello", {
      modelId: "text-embedding-3-small",
      dimensions: 512,
    })
    expect(mockEmbedding).toHaveBeenCalledWith("text-embedding-3-small")
    expect(mockEmbed).toHaveBeenCalledWith(
      expect.objectContaining({
        value: "hello",
        providerOptions: { openai: { dimensions: 512 } },
      }),
    )
    expect(result).toHaveLength(512)
    const length = Math.sqrt(result.reduce((sum, v) => sum + v * v, 0))
    expect(length).toBeCloseTo(1, 6)
  })

  it("refuses a vector of the wrong size", async () => {
    mockEmbed.mockResolvedValue({ embedding: vectorOf(1536, 0.1) })
    await expect(
      generateOpenAIEmbedding("hello", { modelId: "text-embedding-3-small", dimensions: 512 }),
    ).rejects.toThrow("Expected 512 dimensions")
  })

  it("needs the OpenAI key", async () => {
    mockGetOpenAI.mockResolvedValue(null)
    await expect(
      generateOpenAIEmbedding("hello", { modelId: "text-embedding-3-small", dimensions: 512 }),
    ).rejects.toThrow("OpenAI API key not configured")
  })
})

describe("graph and memory embeddings route by model id", () => {
  it("graph: an OpenAI model id goes to OpenAI, not Bedrock", async () => {
    mockGetSetting.mockResolvedValue("text-embedding-3-small")
    mockEmbed.mockResolvedValue({ embedding: vectorOf(512, 1) })
    const result = await generateGraphEmbedding("Budget decision")
    expect(result).toHaveLength(512)
    expect(mockBedrockSend).not.toHaveBeenCalled()
  })

  it("memory: an OpenAI model id goes to OpenAI, not Bedrock", async () => {
    mockGetSetting.mockImplementation(async (key: unknown) =>
      key === "MEMORY_EMBEDDING_MODEL_ID" ? "text-embedding-3-small" : null,
    )
    mockEmbed.mockResolvedValue({ embedding: vectorOf(512, 1) })
    const result = await generateMemoryEmbedding("I teach 5th grade")
    expect(result).toHaveLength(512)
    expect(mockBedrockSend).not.toHaveBeenCalled()
  })

  it("graph: a Titan model id still goes to Bedrock", async () => {
    mockGetSetting.mockResolvedValue("amazon.titan-embed-text-v2:0")
    mockBedrockSend.mockResolvedValue({
      body: new TextEncoder().encode(JSON.stringify({ embedding: vectorOf(512, 0.02) })),
    })
    await generateGraphEmbedding("Budget decision")
    expect(mockBedrockSend).toHaveBeenCalled()
    expect(mockEmbed).not.toHaveBeenCalled()
  })
})
