/**
 * Content safety boundary for AI inputs and outputs.
 *
 * Input runs, in order, whichever of these are on:
 *  1. the local personal-identifier gate (SAFETY_PII_BLOCK, fork: MESD):
 *     regex, on the server, before anything leaves;
 *  2. OpenAI moderation (SAFETY_OPENAI_MODERATION, fork: MESD);
 *  (1 and 2 are switched in Admin → Settings; the env var is the default
 *  until an admin saves one: see safety-toggles.ts)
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
import { personalDataBlockedMessage } from "./local-pii-gate";
import { moderateText } from "./openai-moderation";
import { checkPersonalData } from "./personal-data-check";
import { getSafetyToggles } from "./safety-toggles";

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

  /** True when any input check is on (async: the fork's switches are settings). */
  async isEnabled(): Promise<boolean> {
    if (this.guardrailsService.isEnabled()) return true;
    const toggles = await getSafetyToggles();
    return toggles.piiGate || toggles.moderation;
  }

  isGuardrailsEnabled(): boolean {
    return this.guardrailsService.isEnabled();
  }

  /**
   * `documentTexts` (fork): the exact parts of `content` that came from a
   * document, where lists of email addresses and phone numbers are allowed.
   */
  async processInput(
    content: string,
    sessionId: string,
    options: { documentTexts?: readonly string[] } = {},
  ): Promise<ContentSafetyResult> {
    const requestId = generateRequestId();
    const startTime = Date.now();
    this.log.info("Processing input content", {
      requestId,
      contentLength: content.length,
      sessionId,
      guardrailsEnabled: this.guardrailsService.isEnabled(),
    });

    // Settings reads fall back to env/cache on a DB error, never throw.
    const toggles = await getSafetyToggles();

    // 1. Local, before anything leaves the server. Outside the try below on
    // purpose: that one fails OPEN, and this check has no reason to fail.
    if (toggles.piiGate) {
      const kinds = await checkPersonalData(content, options.documentTexts);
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
      if (toggles.moderation) {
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
