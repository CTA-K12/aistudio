/**
 * Nexus message feedback and the admin routing review (fork migration 903).
 *
 * Feedback is one thumbs-up/down per user per answer, with an optional
 * comment. The routing review lists recent Nexus turns with the router's
 * decision (`nexus_messages.metadata.routing`), a short preview of the
 * question and the feedback the answer got.
 */

import { and, desc, eq, sql } from "drizzle-orm"
import { executeQuery, toPgRows } from "@/lib/db/drizzle-client"
import { nexusMessages } from "@/lib/db/schema/tables/nexus-messages"
import { nexusMessageFeedback } from "@/lib/db/schema/tables/nexus-message-feedback"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Characters of the staff question an admin sees in the routing review. */
export const ROUTING_REVIEW_PREVIEW_CHARS = 80

export type FeedbackMatch = "exact" | "latest"

/**
 * Which saved answer a feedback click is about.
 *
 * A message loaded from history carries its `nexus_messages` id, so it is
 * matched exactly. A message streamed in this page session still has the
 * browser-side id the AI SDK gave it (the row is written after the stream
 * ends, with a database-generated id), so it resolves to the conversation's
 * latest answer; the UI only offers feedback on such a message while it is the
 * last one. Returns null when the conversation has no answer to rate.
 */
export async function resolveFeedbackMessage(
  conversationId: string,
  clientMessageId: string
): Promise<{ messageId: string; match: FeedbackMatch } | null> {
  if (UUID_PATTERN.test(clientMessageId)) {
    const [row] = await executeQuery(
      (db) =>
        db
          .select({ id: nexusMessages.id })
          .from(nexusMessages)
          .where(
            and(
              eq(nexusMessages.id, clientMessageId),
              eq(nexusMessages.conversationId, conversationId),
              eq(nexusMessages.role, "assistant")
            )
          )
          .limit(1),
      "resolveFeedbackMessage-exact"
    )
    // A UUID that is not an answer in this conversation is refused rather
    // than guessed: it names some other row.
    return row ? { messageId: row.id, match: "exact" } : null
  }

  const [latest] = await executeQuery(
    (db) =>
      db
        .select({ id: nexusMessages.id })
        .from(nexusMessages)
        .where(
          and(
            eq(nexusMessages.conversationId, conversationId),
            eq(nexusMessages.role, "assistant")
          )
        )
        .orderBy(desc(nexusMessages.createdAt))
        .limit(1),
    "resolveFeedbackMessage-latest"
  )
  return latest ? { messageId: latest.id, match: "latest" } : null
}

export async function upsertMessageFeedback(input: {
  conversationId: string
  messageId: string
  userId: number
  rating: 1 | -1
  comment: string | null
}): Promise<void> {
  await executeQuery(
    (db) =>
      db
        .insert(nexusMessageFeedback)
        .values({
          conversationId: input.conversationId,
          messageId: input.messageId,
          userId: input.userId,
          rating: input.rating,
          comment: input.comment,
        })
        .onConflictDoUpdate({
          target: [nexusMessageFeedback.messageId, nexusMessageFeedback.userId],
          set: {
            rating: input.rating,
            // ?? null: a cleared comment must overwrite the old one
            comment: input.comment ?? null,
            updatedAt: new Date(),
          },
        }),
    "upsertMessageFeedback"
  )
}

export interface RoutingReviewFilters {
  days: number
  family?: "openai" | "anthropic" | "google"
  tier?: "light" | "medium" | "high"
  feedback?: "rated" | "negative"
  limit: number
  offset: number
}

export interface RoutingReviewRow {
  answeredAt: string
  questionPreview: string
  questionTruncated: boolean
  experienceMode: string | null
  requestedFamily: string | null
  selectedFamily: string | null
  intent: string | null
  tier: string | null
  confidence: number | null
  decisionSource: string | null
  reasonCodes: string[]
  fallbackUsed: boolean
  modelId: string | null
  modelName: string | null
  thumbsUp: number
  thumbsDown: number
  comments: string[]
}

interface RoutingReviewDbRow {
  answered_at: Date | string
  question_preview: string | null
  question_truncated: boolean | null
  routing: Record<string, unknown> | null
  model_id: string | null
  model_name: string | null
  thumbs_up: number | string | null
  thumbs_down: number | string | null
  comments: string[] | null
}

function stringField(routing: Record<string, unknown>, key: string): string | null {
  const value = routing[key]
  return typeof value === "string" ? value : null
}

export function toRoutingReviewRow(row: RoutingReviewDbRow): RoutingReviewRow {
  const routing = row.routing ?? {}
  const confidence = routing.confidence
  const reasonCodes = routing.reasonCodes
  return {
    answeredAt: new Date(row.answered_at).toISOString(),
    questionPreview: row.question_preview ?? "",
    questionTruncated: row.question_truncated === true,
    experienceMode: stringField(routing, "experienceMode"),
    requestedFamily: stringField(routing, "requestedFamily"),
    selectedFamily: stringField(routing, "selectedFamily"),
    intent: stringField(routing, "intent"),
    tier: stringField(routing, "tier"),
    confidence: typeof confidence === "number" ? confidence : null,
    decisionSource: stringField(routing, "decisionSource"),
    reasonCodes: Array.isArray(reasonCodes)
      ? reasonCodes.filter((code): code is string => typeof code === "string")
      : [],
    fallbackUsed: routing.fallbackUsed === true,
    modelId: row.model_id,
    modelName: row.model_name,
    thumbsUp: Number(row.thumbs_up ?? 0),
    thumbsDown: Number(row.thumbs_down ?? 0),
    comments: row.comments ?? [],
  }
}

/**
 * One row per Nexus turn (a question and the answer rows after it), newest
 * first. A multi-step answer is several `nexus_messages` rows; the turn shows
 * the routing of its last row and the feedback given on any of its rows.
 * Only a short preview of the question is returned, never the full text, and
 * no user identity.
 */
export async function listRoutingReview(
  filters: RoutingReviewFilters
): Promise<{ rows: RoutingReviewRow[]; hasMore: boolean }> {
  // ISO string, not a Date: raw postgres.js parameters do not take Date objects.
  const cutoff = new Date(Date.now() - filters.days * 24 * 60 * 60 * 1000).toISOString()
  const familyFilter = filters.family
    ? sql`AND a.metadata->'routing'->>'selectedFamily' = ${filters.family}`
    : sql``
  const tierFilter = filters.tier
    ? sql`AND a.metadata->'routing'->>'tier' = ${filters.tier}`
    : sql``
  const feedbackFilter =
    filters.feedback === "negative"
      ? sql`AND fb.thumbs_down > 0`
      : filters.feedback === "rated"
        ? sql`AND (fb.thumbs_up + fb.thumbs_down) > 0`
        : sql``

  const result = await executeQuery(
    (db) =>
      db.execute(sql`
        WITH msgs AS (
          SELECT m.id, m.conversation_id, m.role, m.content, m.model_id, m.metadata, m.created_at,
                 SUM(CASE WHEN m.role = 'user' THEN 1 ELSE 0 END)
                   OVER (PARTITION BY m.conversation_id ORDER BY m.created_at, m.id) AS turn
            FROM nexus_messages m
            JOIN nexus_conversations c ON c.id = m.conversation_id
           WHERE c.last_message_at >= ${cutoff}::timestamptz
        ),
        turns AS (
          SELECT conversation_id,
                 turn,
                 MAX(created_at) FILTER (WHERE role = 'assistant') AS answered_at,
                 (ARRAY_AGG(id ORDER BY created_at DESC) FILTER (WHERE role = 'assistant'))[1] AS last_answer_id,
                 (ARRAY_AGG(content ORDER BY created_at) FILTER (WHERE role = 'user'))[1] AS question
            FROM msgs
           GROUP BY conversation_id, turn
        )
        SELECT t.answered_at,
               LEFT(regexp_replace(COALESCE(t.question, ''), '\\s+', ' ', 'g'), ${ROUTING_REVIEW_PREVIEW_CHARS}) AS question_preview,
               char_length(regexp_replace(COALESCE(t.question, ''), '\\s+', ' ', 'g')) > ${ROUTING_REVIEW_PREVIEW_CHARS} AS question_truncated,
               a.metadata->'routing' AS routing,
               am.model_id,
               am.name AS model_name,
               fb.thumbs_up,
               fb.thumbs_down,
               fb.comments
          FROM turns t
          JOIN msgs a ON a.id = t.last_answer_id
          LEFT JOIN ai_models am ON am.id = a.model_id
          LEFT JOIN LATERAL (
            SELECT COUNT(*) FILTER (WHERE f.rating = 1) AS thumbs_up,
                   COUNT(*) FILTER (WHERE f.rating = -1) AS thumbs_down,
                   COALESCE(ARRAY_REMOVE(ARRAY_AGG(f.comment ORDER BY f.created_at), NULL), '{}') AS comments
              FROM nexus_message_feedback f
              JOIN msgs fm ON fm.id = f.message_id
             WHERE fm.conversation_id = t.conversation_id
               AND fm.turn = t.turn
          ) fb ON true
         WHERE t.answered_at >= ${cutoff}::timestamptz
           AND a.metadata ? 'routing'
           ${familyFilter}
           ${tierFilter}
           ${feedbackFilter}
         ORDER BY t.answered_at DESC
         LIMIT ${filters.limit + 1}
        OFFSET ${filters.offset}
      `),
    "listRoutingReview"
  )

  const rows = toPgRows<RoutingReviewDbRow>(result)
  return {
    rows: rows.slice(0, filters.limit).map(toRoutingReviewRow),
    hasMore: rows.length > filters.limit,
  }
}
