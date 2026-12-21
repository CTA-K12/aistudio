/** @jest-environment node */

jest.mock("@/lib/logger", () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
}))
jest.mock("@/lib/settings-manager", () => ({
  Settings: { getOpenAI: jest.fn(async () => "sk-test") },
}))

import {
  DEFAULT_MODERATION_BLOCK_CATEGORIES,
  clearModerationCache,
  evaluateModerationResponse,
  moderateText,
  moderationBlockCategories,
  moderationChunks,
} from "@/lib/safety/openai-moderation"

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })
}

describe("moderationBlockCategories", () => {
  const original = process.env.SAFETY_MODERATION_BLOCK_CATEGORIES
  afterEach(() => {
    if (original === undefined) delete process.env.SAFETY_MODERATION_BLOCK_CATEGORIES
    else process.env.SAFETY_MODERATION_BLOCK_CATEGORIES = original
  })

  it("defaults to the narrow set", () => {
    expect([...moderationBlockCategories(undefined)].sort()).toEqual(
      [...DEFAULT_MODERATION_BLOCK_CATEGORIES].sort(),
    )
  })

  it("reads a comma list", () => {
    expect([...moderationBlockCategories(" Hate , sexual/minors,")].sort()).toEqual([
      "hate",
      "sexual/minors",
    ])
  })
})

describe("evaluateModerationResponse", () => {
  it("logs flagged categories but blocks only the configured ones", () => {
    const outcome = evaluateModerationResponse(
      {
        results: [
          { flagged: true, categories: { "self-harm": true, violence: false } },
          { flagged: true, categories: { "sexual/minors": true } },
        ],
      },
      new Set(["sexual/minors"]),
    )
    expect(outcome).toEqual({
      allowed: false,
      blockedCategories: ["sexual/minors"],
      flaggedCategories: ["self-harm", "sexual/minors"],
    })
  })

  it("lets a counselor's self-harm question through by default", () => {
    const outcome = evaluateModerationResponse(
      { results: [{ flagged: true, categories: { "self-harm": true, "self-harm/intent": true } }] },
      moderationBlockCategories(undefined),
    )
    expect(outcome.allowed).toBe(true)
    expect(outcome.flaggedCategories).toEqual(["self-harm", "self-harm/intent"])
  })
})

describe("moderationChunks", () => {
  it("splits long text and caps the number of chunks", () => {
    expect(moderationChunks("short")).toEqual(["short"])
    expect(moderationChunks("x".repeat(8001))).toHaveLength(2)
    expect(moderationChunks("x".repeat(8000 * 20))).toHaveLength(8)
  })
})

describe("moderateText", () => {
  beforeEach(() => clearModerationCache())

  it("blocks on a blocking category and caches the result", async () => {
    const fetchImpl = jest.fn(async () =>
      jsonResponse({ results: [{ flagged: true, categories: { "illicit/violent": true } }] }),
    )
    const first = await moderateText("how do I build a weapon", { fetchImpl: fetchImpl as unknown as typeof fetch })
    const second = await moderateText("how do I build a weapon", { fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(first).toMatchObject({ allowed: false, blockedCategories: ["illicit/violent"], degraded: false })
    expect(second).toEqual(first)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://api.openai.com/v1/moderations")
    expect(JSON.parse(String(init.body))).toEqual({
      model: "omni-moderation-latest",
      input: ["how do I build a weapon"],
    })
  })

  it("fails open on HTTP errors, network errors and a missing key", async () => {
    const http = jest.fn(async () => jsonResponse({ error: "down" }, 503))
    expect(await moderateText("a", { fetchImpl: http as unknown as typeof fetch })).toMatchObject({
      allowed: true,
      degraded: true,
    })
    const network = jest.fn(async () => {
      throw new TypeError("fetch failed")
    })
    expect(await moderateText("b", { fetchImpl: network as unknown as typeof fetch })).toMatchObject({
      allowed: true,
      degraded: true,
    })
    expect(await moderateText("c", { apiKey: "" })).toMatchObject({ allowed: true, degraded: true })
  })
})
