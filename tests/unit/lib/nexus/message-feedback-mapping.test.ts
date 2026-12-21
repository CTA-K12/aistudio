/**
 * @jest-environment node
 *
 * Routing review rows (admin) and which Nexus answers can be rated.
 */

jest.mock("@/lib/db/drizzle-client", () => ({
  executeQuery: jest.fn(),
  toPgRows: jest.fn(),
}))

import {
  ROUTING_REVIEW_PREVIEW_CHARS,
  toRoutingReviewRow,
} from "@/lib/db/drizzle/nexus-message-feedback"
import { canRateMessage } from "@/components/assistant-ui/message-feedback-context"

describe("toRoutingReviewRow", () => {
  it("maps the stored routing decision and feedback counts", () => {
    const row = toRoutingReviewRow({
      answered_at: "2026-12-21T05:59:34.000Z",
      question_preview: "What's 15% of 80?",
      question_truncated: false,
      routing: {
        tier: "light",
        intent: "general",
        confidence: 1,
        reasonCodes: ["simple_math_question"],
        decisionSource: "classifier",
        experienceMode: "advanced",
        requestedFamily: "openai",
        selectedFamily: "openai",
        fallbackUsed: false,
      },
      model_id: "gpt-6-luna",
      model_name: "GPT-6 Luna",
      thumbs_up: "1",
      thumbs_down: 0,
      comments: ["Quick and right"],
    })
    expect(row).toEqual({
      answeredAt: "2026-12-21T05:59:34.000Z",
      questionPreview: "What's 15% of 80?",
      questionTruncated: false,
      experienceMode: "advanced",
      requestedFamily: "openai",
      selectedFamily: "openai",
      intent: "general",
      tier: "light",
      confidence: 1,
      decisionSource: "classifier",
      reasonCodes: ["simple_math_question"],
      fallbackUsed: false,
      modelId: "gpt-6-luna",
      modelName: "GPT-6 Luna",
      thumbsUp: 1,
      thumbsDown: 0,
      comments: ["Quick and right"],
    })
  })

  it("tolerates missing or malformed routing fields", () => {
    const row = toRoutingReviewRow({
      answered_at: new Date("2026-12-21T00:00:00Z"),
      question_preview: null,
      question_truncated: null,
      routing: { tier: 3, reasonCodes: ["ok", 7], confidence: "high" },
      model_id: null,
      model_name: null,
      thumbs_up: null,
      thumbs_down: null,
      comments: null,
    })
    expect(row).toMatchObject({
      questionPreview: "",
      questionTruncated: false,
      tier: null,
      confidence: null,
      reasonCodes: ["ok"],
      thumbsUp: 0,
      thumbsDown: 0,
      comments: [],
    })
  })

  it("previews 80 characters", () => {
    expect(ROUTING_REVIEW_PREVIEW_CHARS).toBe(80)
  })
})

describe("canRateMessage", () => {
  it("allows a saved answer anywhere, a streamed one only while last", () => {
    expect(canRateMessage("9b2f0c1e-7a4d-4c55-9a77-1f3e2d4c5b6a", false)).toBe(true)
    expect(canRateMessage("aisdk-msg-1", true)).toBe(true)
    expect(canRateMessage("aisdk-msg-1", false)).toBe(false)
  })
})
