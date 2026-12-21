"use server"

import { z } from "zod"
import { createLogger, generateRequestId, startTimer, sanitizeForLogging } from "@/lib/logger"
import { handleError, ErrorFactories, createSuccess } from "@/lib/error-utils"
import { requireRole } from "@/lib/auth/role-helpers"
import {
  listRoutingReview,
  type RoutingReviewRow,
} from "@/lib/db/drizzle/nexus-message-feedback"
import type { ActionState } from "@/types"

const filtersSchema = z.object({
  days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]).default(7),
  family: z.enum(["openai", "anthropic", "google"]).optional(),
  tier: z.enum(["light", "medium", "high"]).optional(),
  feedback: z.enum(["rated", "negative"]).optional(),
  page: z.number().int().min(0).max(1000).default(0),
})

export type RoutingReviewFilterInput = z.input<typeof filtersSchema>

const PAGE_SIZE = 50

/**
 * Recent Nexus turns with the router's decision and staff feedback, for
 * administrators. Shows only a short preview of each question and no user
 * identity.
 */
export async function getRoutingReviewAction(
  input: RoutingReviewFilterInput
): Promise<ActionState<{ rows: RoutingReviewRow[]; hasMore: boolean; pageSize: number }>> {
  const requestId = generateRequestId()
  const timer = startTimer("getRoutingReview")
  const log = createLogger({ requestId, action: "getRoutingReview" })

  try {
    await requireRole("administrator")

    const parsed = filtersSchema.safeParse(input)
    if (!parsed.success) {
      throw ErrorFactories.validationFailed(
        parsed.error.issues.map((issue) => ({
          field: issue.path.join(".") || "filters",
          message: issue.message,
        }))
      )
    }
    const filters = parsed.data
    log.info("Fetching routing review", { filters: sanitizeForLogging(filters) })

    const result = await listRoutingReview({
      days: filters.days,
      family: filters.family,
      tier: filters.tier,
      feedback: filters.feedback,
      limit: PAGE_SIZE,
      offset: filters.page * PAGE_SIZE,
    })

    timer({ status: "success" })
    return createSuccess({ ...result, pageSize: PAGE_SIZE }, "Routing review loaded")
  } catch (error) {
    timer({ status: "error" })
    return handleError(error, "Failed to load the routing review", {
      context: "getRoutingReview",
      requestId,
      operation: "getRoutingReview",
    })
  }
}
