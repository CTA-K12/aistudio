/** @jest-environment node */
/**
 * In-app embedding of legacy repository chunks (fork: CTA).
 * Uses the global drizzle-client mock from jest.setup.js. `jest` is the
 * global (not imported) so next/jest hoists the jest.mock calls.
 */
import { beforeEach, describe, expect, it } from "@jest/globals"

/* eslint-disable no-var */
var mockGenerateEmbeddings = jest.fn()
var mockWarn = jest.fn()
/* eslint-enable no-var */

jest.mock("server-only", () => ({}))
jest.mock("@/lib/ai-helpers", () => ({
  generateEmbeddings: (texts: string[]) => mockGenerateEmbeddings(texts),
}))
jest.mock("@/lib/logger", () => ({
  createLogger: () => ({ info: jest.fn(), warn: mockWarn, debug: jest.fn(), error: jest.fn() }),
}))

import { executeQuery } from "@/lib/db/drizzle-client"
import {
  embedRepositoryItemChunks,
  MAX_EMBEDDING_INPUT_CHARS,
} from "@/lib/repositories/legacy-chunk-embeddings"

const mockExecuteQuery = executeQuery as unknown as jest.Mock

beforeEach(() => {
  jest.clearAllMocks()
  mockExecuteQuery.mockReset()
})

describe("embedRepositoryItemChunks", () => {
  it("embeds each chunk still missing an embedding and saves it", async () => {
    const long = "x".repeat(MAX_EMBEDDING_INPUT_CHARS + 500)
    mockExecuteQuery.mockImplementation(async (_fn: unknown, name: unknown) =>
      name === "legacyChunkEmbeddings.loadChunks"
        ? [
            { id: 1, content: "Board policy 2050" },
            { id: 2, content: "   " },
            { id: 3, content: long },
          ]
        : undefined,
    )
    mockGenerateEmbeddings.mockResolvedValue([[0.1], [0.2]])

    expect(await embedRepositoryItemChunks(42)).toBe(2)

    expect(mockGenerateEmbeddings).toHaveBeenCalledWith([
      "Board policy 2050",
      "x".repeat(MAX_EMBEDDING_INPUT_CHARS),
    ])
    const saves = mockExecuteQuery.mock.calls.filter(
      ([, name]) => name === "legacyChunkEmbeddings.saveEmbedding",
    )
    expect(saves).toHaveLength(2)
  })

  it("does nothing when every chunk already has an embedding", async () => {
    mockExecuteQuery.mockResolvedValue([])
    expect(await embedRepositoryItemChunks(42)).toBe(0)
    expect(mockGenerateEmbeddings).not.toHaveBeenCalled()
  })

  it("logs and carries on when the embedding provider fails", async () => {
    mockExecuteQuery.mockResolvedValue([{ id: 1, content: "text" }])
    mockGenerateEmbeddings.mockRejectedValue(new Error("OpenAI down"))
    expect(await embedRepositoryItemChunks(42)).toBe(0)
    expect(mockWarn).toHaveBeenCalled()
  })
})
