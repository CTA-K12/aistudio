/**
 * @jest-environment node
 *
 * Staff feedback on Nexus answers (fork migration 903): only the
 * conversation's owner can rate, input is validated, and the answer a click
 * names is resolved before anything is written.
 */

const mockGetServerSession = jest.fn()
const mockGetCurrentUser = jest.fn()
const mockGetConversationById = jest.fn()
const mockResolveFeedbackMessage = jest.fn()
const mockUpsertMessageFeedback = jest.fn()

jest.mock("@/lib/auth/server-session", () => ({
  getServerSession: () => mockGetServerSession(),
}))
jest.mock("@/actions/db/get-current-user-action", () => ({
  getCurrentUserAction: () => mockGetCurrentUser(),
}))
jest.mock("@/lib/db/drizzle/nexus-conversations", () => ({
  getConversationById: (...args: unknown[]) => mockGetConversationById(...args),
}))
jest.mock("@/lib/db/drizzle/nexus-message-feedback", () => ({
  resolveFeedbackMessage: (...args: unknown[]) => mockResolveFeedbackMessage(...args),
  upsertMessageFeedback: (...args: unknown[]) => mockUpsertMessageFeedback(...args),
}))
jest.mock("@/lib/logger", () => ({
  createLogger: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  generateRequestId: () => "req-1",
  startTimer: () => jest.fn(),
  getLogContext: () => ({}),
  sanitizeForLogging: (value: unknown) => value,
}))

import { submitNexusMessageFeedbackAction } from "@/actions/nexus/message-feedback.actions"

const CONVERSATION_ID = "4ce24d7f-2c03-4d65-bd84-2b1225739cf0"
const MESSAGE_ID = "9b2f0c1e-7a4d-4c55-9a77-1f3e2d4c5b6a"

beforeEach(() => {
  jest.clearAllMocks()
  mockGetServerSession.mockResolvedValue({ sub: "google-sub" })
  mockGetCurrentUser.mockResolvedValue({ isSuccess: true, data: { user: { id: 42 } } })
  mockGetConversationById.mockResolvedValue({ id: CONVERSATION_ID })
  mockResolveFeedbackMessage.mockResolvedValue({ messageId: MESSAGE_ID, match: "exact" })
  mockUpsertMessageFeedback.mockResolvedValue(undefined)
})

describe("submitNexusMessageFeedbackAction", () => {
  it("records a thumbs down with a trimmed comment on the resolved answer", async () => {
    const result = await submitNexusMessageFeedbackAction({
      conversationId: CONVERSATION_ID,
      clientMessageId: MESSAGE_ID,
      rating: -1,
      comment: "  Too long for a quick question  ",
    })

    expect(result.isSuccess).toBe(true)
    expect(mockGetConversationById).toHaveBeenCalledWith(CONVERSATION_ID, 42)
    expect(mockUpsertMessageFeedback).toHaveBeenCalledWith({
      conversationId: CONVERSATION_ID,
      messageId: MESSAGE_ID,
      userId: 42,
      rating: -1,
      comment: "Too long for a quick question",
    })
  })

  it("stores no comment for a blank one", async () => {
    await submitNexusMessageFeedbackAction({
      conversationId: CONVERSATION_ID,
      clientMessageId: "aisdk-msg-1",
      rating: 1,
      comment: "   ",
    })
    expect(mockUpsertMessageFeedback).toHaveBeenCalledWith(
      expect.objectContaining({ rating: 1, comment: null })
    )
  })

  it("refuses a conversation the user does not own, writing nothing", async () => {
    mockGetConversationById.mockResolvedValue(null)
    const result = await submitNexusMessageFeedbackAction({
      conversationId: CONVERSATION_ID,
      clientMessageId: MESSAGE_ID,
      rating: 1,
    })
    expect(result.isSuccess).toBe(false)
    expect(mockResolveFeedbackMessage).not.toHaveBeenCalled()
    expect(mockUpsertMessageFeedback).not.toHaveBeenCalled()
  })

  it("refuses without a session", async () => {
    mockGetServerSession.mockResolvedValue(null)
    const result = await submitNexusMessageFeedbackAction({
      conversationId: CONVERSATION_ID,
      clientMessageId: MESSAGE_ID,
      rating: 1,
    })
    expect(result.isSuccess).toBe(false)
    expect(mockUpsertMessageFeedback).not.toHaveBeenCalled()
  })

  it("refuses when the answer cannot be resolved", async () => {
    mockResolveFeedbackMessage.mockResolvedValue(null)
    const result = await submitNexusMessageFeedbackAction({
      conversationId: CONVERSATION_ID,
      clientMessageId: MESSAGE_ID,
      rating: 1,
    })
    expect(result.isSuccess).toBe(false)
    expect(mockUpsertMessageFeedback).not.toHaveBeenCalled()
  })

  it("validates the rating, ids and comment length", async () => {
    for (const input of [
      { conversationId: CONVERSATION_ID, clientMessageId: MESSAGE_ID, rating: 0 },
      { conversationId: "not-a-uuid", clientMessageId: MESSAGE_ID, rating: 1 },
      { conversationId: CONVERSATION_ID, clientMessageId: "", rating: 1 },
      { conversationId: CONVERSATION_ID, clientMessageId: MESSAGE_ID, rating: 1, comment: "x".repeat(1001) },
    ]) {
      const result = await submitNexusMessageFeedbackAction(
        input as Parameters<typeof submitNexusMessageFeedbackAction>[0]
      )
      expect(result.isSuccess).toBe(false)
    }
    expect(mockUpsertMessageFeedback).not.toHaveBeenCalled()
  })
})
