"use client";

import { useState, type FC } from "react";
import { useMessage } from "@assistant-ui/react";
import { ThumbsDownIcon, ThumbsUpIcon } from "lucide-react";
import { TooltipIconButton } from "@/components/assistant-ui/tooltip-icon-button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";
import { submitNexusMessageFeedbackAction } from "@/actions/nexus/message-feedback.actions";
import { canRateMessage, useMessageFeedbackContext } from "./message-feedback-context";

const COMMENT_MAX = 1000;

type Rating = 1 | -1;

/** Thumbs up/down on a Nexus answer, with an optional comment after a thumbs down. */
export const MessageFeedbackButtons: FC = () => {
  const feedback = useMessageFeedbackContext();
  const message = useMessage();
  const [rating, setRating] = useState<Rating | null>(null);
  const [saving, setSaving] = useState(false);
  const [commentOpen, setCommentOpen] = useState(false);
  const [comment, setComment] = useState("");

  const conversationId = feedback?.conversationId ?? null;
  if (!conversationId || message.role !== "assistant" || !canRateMessage(message.id, message.isLast)) {
    return null;
  }

  const submit = async (next: Rating, nextComment?: string): Promise<boolean> => {
    setSaving(true);
    try {
      const result = await submitNexusMessageFeedbackAction({
        conversationId,
        clientMessageId: message.id,
        rating: next,
        comment: nextComment?.trim() ? nextComment.trim() : undefined,
      });
      if (!result.isSuccess) {
        toast({ title: "Feedback not saved", description: result.message, variant: "destructive" });
        return false;
      }
      setRating(next);
      return true;
    } finally {
      setSaving(false);
    }
  };

  const onThumbsUp = async () => {
    setCommentOpen(false);
    await submit(1);
  };

  const onThumbsDown = async () => {
    if (await submit(-1)) setCommentOpen(true);
  };

  const onSendComment = async () => {
    if (await submit(-1, comment)) {
      setCommentOpen(false);
      toast({ title: "Thanks, your comment was saved" });
    }
  };

  return (
    <Popover open={commentOpen} onOpenChange={setCommentOpen}>
      <PopoverAnchor asChild>
        <span className="flex gap-1">
          <TooltipIconButton
            tooltip="Good answer"
            aria-pressed={rating === 1}
            disabled={saving}
            onClick={onThumbsUp}
            data-testid="nexus-feedback-up"
          >
            <ThumbsUpIcon className={cn(rating === 1 && "fill-current text-foreground")} />
          </TooltipIconButton>
          <TooltipIconButton
            tooltip="Bad answer"
            aria-pressed={rating === -1}
            disabled={saving}
            onClick={onThumbsDown}
            data-testid="nexus-feedback-down"
          >
            <ThumbsDownIcon className={cn(rating === -1 && "fill-current text-foreground")} />
          </TooltipIconButton>
        </span>
      </PopoverAnchor>
      <PopoverContent align="start" className="w-80 space-y-2">
        <label htmlFor={`feedback-comment-${message.id}`} className="text-sm font-medium">
          What went wrong? (optional)
        </label>
        <Textarea
          id={`feedback-comment-${message.id}`}
          value={comment}
          maxLength={COMMENT_MAX}
          onChange={(event) => setComment(event.target.value)}
          placeholder="Wrong answer, too long, wrong kind of model…"
          rows={3}
        />
        <p className="text-muted-foreground text-xs">
          Admins see this comment. Leave out names and student details.
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setCommentOpen(false)}>
            Skip
          </Button>
          <Button size="sm" disabled={saving || !comment.trim()} onClick={onSendComment}>
            Send
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
};
