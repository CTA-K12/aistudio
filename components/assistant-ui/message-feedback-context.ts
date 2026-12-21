import { createContext, useContext } from "react";

/**
 * Turns on thumbs-up/down for assistant answers. Only Nexus provides it (the
 * shared Thread is also used by Assistant Architect and decision capture,
 * whose messages are not `nexus_messages` rows); `null` means no buttons.
 */
export interface MessageFeedbackContextValue {
  conversationId: string | null;
}

export const MessageFeedbackContext = createContext<MessageFeedbackContextValue | null>(null);

export const useMessageFeedbackContext = () => useContext(MessageFeedbackContext);

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether an answer can be rated. One loaded from history carries its saved
 * id; one streamed in this session only has a browser id until reload, and the
 * server maps that to the conversation's latest answer, so it can be rated
 * only while it is the last message.
 */
export function canRateMessage(messageId: string, isLast: boolean): boolean {
  return UUID_PATTERN.test(messageId) || isLast;
}
