/**
 * Content safety boundary for AI inputs and outputs.
 *
 * Input runs, in order, whichever of these are on:
 *  1. the local personal-identifier gate (SAFETY_PII_BLOCK=true, fork: MESD):
 *     regex, on the server, before anything leaves;
 *  2. OpenAI moderation (SAFETY_OPENAI_MODERATION=true, fork: MESD);
 *  3. Bedrock Guardrails (upstream; off without AWS).
 * Output runs Bedrock Guardrails only.
 *
 * PII is not rewritten on inference paths: a message with an identifier is
 * stopped, not redacted. The two durable-content PII gates use the separate
 * detect-only service in `pii-detection-service.ts`.
 */

import { createLogger, generateRequestId } from "@/lib/logger";
import {
  BedrockGuardrailsService,
  getBedrockGuardrailsService,
} from "./bedrock-guardrails-service";
import type { GuardrailsConfig, SafetyCheckResult } from "./types";
import {
  findBlockingPersonalData,
  personalDataBlockedMessage,
} from "./local-pii-gate";
import { moderateText } from "./openai-moderation";

/** SAFETY_PII_BLOCK: stop messages with personal identifiers (fork: MESD). */
export function localPiiGateEnabled(): boolean {
  return process.env.SAFETY_PII_BLOCK === "true";
}

/** SAFETY_OPENAI_MODERATION: run OpenAI's moderation check (fork: MESD). */
export function openAiModerationEnabled(): boolean {
  return process.env.SAFETY_OPENAI_MODERATION === "true";
}

const MODERATION_BLOCKED_MESSAGE =
  "Not sent: this request was stopped by AI Studio's content safety check. " +
  "If you think this is a mistake, rephrase it or contact the AI Studio team.";

export interface ContentSafetyResult extends SafetyCheckResult {
  requestId: string;
  processingTimeMs: number;
  /** Guardrails never rewrite allowed content. */
  contentModified: false;
}

export class ContentSafetyService {
  private readonly guardrailsService: BedrockGuardrailsService;
  private readonly log = createLogger({ module: "ContentSafetyService" });

  constructor(config?: Partial<GuardrailsConfig>) {
    this.guardrailsService = getBedrockGuardrailsService(config);
  }

  /** True when any input or output check is on. */
  isEnabled(): boolean {
    return (
      this.guardrailsService.isEnabled() ||
      localPiiGateEnabled() ||
      openAiModerationEnabled()
    );
  }

  isGuardrailsEnabled(): boolean {
    return this.guardrailsService.isEnabled();
  }

  async processInput(
    content: string,
    sessionId: string,
  ): Promise<ContentSafetyResult> {
    const requestId = generateRequestId();
    const startTime = Date.now();
    this.log.info("Processing input content", {
      requestId,
      contentLength: content.length,
      sessionId,
      guardrailsEnabled: this.guardrailsService.isEnabled(),
    });

    // 1. Local, before anything leaves the server. Outside the try below on
    // purpose: that one fails OPEN, and this check has no reason to fail.
    if (localPiiGateEnabled()) {
      const kinds = findBlockingPersonalData(content);
      if (kinds.length > 0) {
        this.log.warn("Input blocked: personal identifiers", { requestId, kinds });
        return {
          allowed: false,
          processedContent: content,
          blockedReason: "personal_data",
          blockedMessage: personalDataBlockedMessage(kinds),
          blockedCategories: ["Personal information"],
          requestId,
          processingTimeMs: Date.now() - startTime,
          contentModified: false,
        };
      }
    }

    try {
      // 2. OpenAI moderation (fails open inside moderateText).
      if (openAiModerationEnabled()) {
        const moderation = await moderateText(content);
        if (!moderation.allowed) {
          this.log.warn("Input blocked by moderation", {
            requestId,
            categories: moderation.blockedCategories,
          });
          return {
            allowed: false,
            processedContent: content,
            blockedReason: "moderation",
            blockedMessage: MODERATION_BLOCKED_MESSAGE,
            blockedCategories: moderation.blockedCategories,
            requestId,
            processingTimeMs: Date.now() - startTime,
            contentModified: false,
          };
        }
      }

      // 3. Bedrock Guardrails (upstream).
      if (this.guardrailsService.isEnabled()) {
        const safetyResult = await this.guardrailsService.evaluateInput(
          content,
          sessionId,
        );
        if (!safetyResult.allowed) {
          this.log.warn("Input blocked by guardrails", {
            requestId,
            reason: safetyResult.blockedReason,
            categories: safetyResult.blockedCategories,
          });
          return {
            ...safetyResult,
            requestId,
            processingTimeMs: Date.now() - startTime,
            contentModified: false,
          };
        }
      }

      return {
        allowed: true,
        processedContent: content,
        requestId,
        processingTimeMs: Date.now() - startTime,
        contentModified: false,
      };
    } catch (error) {
      this.log.error("Input processing failed", {
        requestId,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        allowed: true,
        processedContent: content,
        requestId,
        processingTimeMs: Date.now() - startTime,
        contentModified: false,
      };
    }
  }

  async processOutput(
    content: string,
    modelId: string,
    provider: string,
    sessionId: string,
  ): Promise<ContentSafetyResult> {
    const requestId = generateRequestId();
    const startTime = Date.now();
    this.log.info("Processing output content", {
      requestId,
      contentLength: content.length,
      modelId,
      provider,
      sessionId,
      guardrailsEnabled: this.guardrailsService.isEnabled(),
    });

    try {
      if (this.guardrailsService.isEnabled()) {
        const safetyResult = await this.guardrailsService.evaluateOutput(
          content,
          modelId,
          provider,
          sessionId,
        );
        if (!safetyResult.allowed) {
          this.log.warn("Output blocked by guardrails", {
            requestId,
            reason: safetyResult.blockedReason,
            categories: safetyResult.blockedCategories,
            modelId,
            provider,
          });
          return {
            ...safetyResult,
            requestId,
            processingTimeMs: Date.now() - startTime,
            contentModified: false,
          };
        }
      }

      return {
        allowed: true,
        processedContent: content,
        requestId,
        processingTimeMs: Date.now() - startTime,
        contentModified: false,
      };
    } catch (error) {
      this.log.error("Output processing failed", {
        requestId,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        allowed: true,
        processedContent: content,
        requestId,
        processingTimeMs: Date.now() - startTime,
        contentModified: false,
      };
    }
  }

  async checkInputSafety(
    content: string,
    sessionId?: string,
  ): Promise<SafetyCheckResult> {
    if (!this.guardrailsService.isEnabled()) {
      return { allowed: true, processedContent: content };
    }
    return this.guardrailsService.evaluateInput(content, sessionId);
  }

  async checkOutputSafety(
    content: string,
    modelId: string,
    provider: string,
    sessionId?: string,
  ): Promise<SafetyCheckResult> {
    if (!this.guardrailsService.isEnabled()) {
      return { allowed: true, processedContent: content };
    }
    return this.guardrailsService.evaluateOutput(
      content,
      modelId,
      provider,
      sessionId,
    );
  }

  getStatus(): {
    guardrailsEnabled: boolean;
    guardrailsConfig: ReturnType<BedrockGuardrailsService["getConfig"]>;
  } {
    return {
      guardrailsEnabled: this.guardrailsService.isEnabled(),
      guardrailsConfig: this.guardrailsService.getConfig(),
    };
  }
}

let contentSafetyServiceInstance: ContentSafetyService | null = null;

export function getContentSafetyService(
  config?: Partial<GuardrailsConfig>,
): ContentSafetyService {
  if (!contentSafetyServiceInstance) {
    contentSafetyServiceInstance = new ContentSafetyService(config);
  }
  return contentSafetyServiceInstance;
}

export function resetContentSafetyService(): void {
  contentSafetyServiceInstance = null;
}
