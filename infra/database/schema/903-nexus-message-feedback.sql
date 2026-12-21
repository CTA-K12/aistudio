-- 903: staff feedback on Nexus answers (fork only).
--
-- One thumbs-up/down per user per answer, with an optional comment, shown to
-- admins next to the routing decision on Admin -> Routing review. Rows go
-- with their message, conversation or user (ON DELETE CASCADE), so retention
-- sweeps that delete conversations delete the feedback too.

CREATE TABLE IF NOT EXISTS nexus_message_feedback (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    conversation_id UUID NOT NULL REFERENCES nexus_conversations(id) ON DELETE CASCADE,
    message_id UUID NOT NULL REFERENCES nexus_messages(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    rating SMALLINT NOT NULL CHECK (rating IN (-1, 1)),
    comment TEXT CHECK (comment IS NULL OR char_length(comment) <= 1000),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT nexus_message_feedback_message_user_key UNIQUE (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_nexus_message_feedback_created_at
    ON nexus_message_feedback (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_nexus_message_feedback_conversation
    ON nexus_message_feedback (conversation_id);

DROP TRIGGER IF EXISTS update_nexus_message_feedback_updated_at ON nexus_message_feedback;

CREATE TRIGGER update_nexus_message_feedback_updated_at
    BEFORE UPDATE ON nexus_message_feedback
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
