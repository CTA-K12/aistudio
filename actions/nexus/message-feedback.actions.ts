"use server"

import { z } from "zod"
import { createLogger, generateRequestId, startTimer } from "@/lib/logger"
import { handleError, ErrorFactories, createSuccess } from "@/lib/error-utils"
import { getServerSession } from "@/lib/auth/server-session"
import { getCurrentUserAction } from "@/actions/db/get-current-user-action"
import { getConversationById } from "@/lib/db/drizzle/nexus-conversations"
import {
  resolveFeedbackMessage,
  upsertMessageFeedback,
  type FeedbackMatch,
} from "@/lib/db/drizzle/nexus-message-feedback"
import type { ActionState } from "@/types"

const feedbackInputSchema = z.object({
  conversationId: z.string().uuid(),
  clientMessageId: z.string().min(1).max(200),
  rating: z.union([z.literal(1), z.literal(-1)]),
  comment: z.string().trim().max(1000).optional(),
})

export type NexusMessageFeedbackInput = z.input<typeof feedbackInputSchema>

/**
 * Record a staff member's thumbs-up/down (and optional comment) on one of
 * their own Nexus answers. Re-rating replaces the earlier rating.
 */
export async function submitNexusMessageFeedbackAction(
  input: NexusMessageFeedbackInput
): Promise<ActionState<{ match: FeedbackMatch }>> {
  const requestId = generateRequestId()
  const timer = startTimer("submitNexusMessageFeedback")
  const log = createLogger({ requestId, action: "submitNexusMessageFeedback" })

  try {
    const parsed = feedbackInputSchema.safeParse(input)
    if (!parsed.success) {
      throw ErrorFactories.validationFailed(
        parsed.error.issues.map((issue) => ({
          field: issue.path.join(".") || "input",
          message: issue.message,
        }))
      )
    }
    const { conversationId, clientMessageId, rating } = parsed.data
    const comment = parsed.data.comment ? parsed.data.comment : null

    const session = await getServerSession()
    if (!session) {
      throw ErrorFactories.authNoSession()
    }
    const currentUser = await getCurrentUserAction()
    if (!currentUser.isSuccess) {
      throw ErrorFactories.authNoSession()
    }
    const userId = currentUser.data.user.id

    // Only the conversation's owner can rate its answers.
    const conversation = await getConversationById(conversationId, userId)
    if (!conversation) {
      log.warn("Feedback for a conversation the user does not own", { conversationId, userId })
      throw ErrorFactories.dbRecordNotFound("nexus_conversations", conversationId)
    }

    const target = await resolveFeedbackMessage(conversationId, clientMessageId)
    if (!target) {
      throw ErrorFactories.dbRecordNotFound("nexus_messages", clientMessageId)
    }

    await upsertMessageFeedback({
      conversationId,
      messageId: target.messageId,
      userId,
      rating,
      comment,
    })

    timer({ status: "success" })
    log.info("Feedback recorded", {
      conversationId,
      rating,
      hasComment: comment !== null,
      match: target.match,
    })
    return createSuccess({ match: target.match }, "Thanks for the feedback")
  } catch (error) {
    timer({ status: "error" })
    return handleError(error, "Could not save your feedback", {
      context: "submitNexusMessageFeedback",
      requestId,
      operation: "submitNexusMessageFeedback",
    })
  }
}
