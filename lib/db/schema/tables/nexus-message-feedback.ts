/**
 * Nexus Message Feedback Table Schema (fork migration 903)
 * Staff thumbs-up/down, with an optional comment, on Nexus answers.
 */

import {
  bigint,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { nexusConversations } from "./nexus-conversations";
import { nexusMessages } from "./nexus-messages";
import { users } from "./users";

export const nexusMessageFeedback = pgTable(
  "nexus_message_feedback",
  {
    // BIGINT GENERATED ALWAYS AS IDENTITY, matching migration 903.
    id: bigint("id", { mode: "number" }).generatedAlwaysAsIdentity().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => nexusConversations.id, { onDelete: "cascade" }),
    messageId: uuid("message_id")
      .notNull()
      .references(() => nexusMessages.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** 1 = thumbs up, -1 = thumbs down */
    rating: smallint("rating").notNull(),
    comment: text("comment"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("nexus_message_feedback_message_user_key").on(table.messageId, table.userId),
    index("idx_nexus_message_feedback_created_at").on(table.createdAt),
    index("idx_nexus_message_feedback_conversation").on(table.conversationId),
  ]
);
