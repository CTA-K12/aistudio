import { createLogger } from '@/lib/logger';
import { createAnthropicModelProvider } from '@/lib/ai/anthropic-provider';
import { BaseProviderAdapter } from './base-adapter';
import { ClaudeAdapter } from './claude-adapter';
import type { StreamRequest } from '../types';

const log = createLogger({ module: 'anthropic-adapter' });

/**
 * Claude on Anthropic's own API (provider id `anthropic`).
 *
 * Shares ClaudeAdapter's model table (capabilities, timeouts, cost estimates,
 * output cap, error handling), which is about Claude rather than Bedrock. Only
 * the client differs: model IDs are Anthropic's (`claude-sonnet-4-5`), with no
 * `us.anthropic.` prefix, and Bedrock-hosted GPT models do not apply.
 */
export class AnthropicAdapter extends ClaudeAdapter {
  protected providerName = 'anthropic';

  async createModel(modelId: string) {
    try {
      log.debug(`Creating Anthropic model: ${modelId}`, { modelId });
      const anthropic = await createAnthropicModelProvider();
      this.providerClient = anthropic;
      return anthropic(modelId);
    } catch (error) {
      log.error('Failed to create Anthropic model', {
        modelId,
        error: error instanceof Error ? error.message : String(error)
      });
      throw error;
    }
  }

  /**
   * Base options only. ClaudeAdapter adds an `anthropic` block for legacy
   * `claude-4*` IDs whose keys are not Anthropic API options; on Bedrock that
   * block is never read, but here the `anthropic` key is the live one.
   */
  getProviderOptions(modelId: string, options?: StreamRequest['options']): Record<string, unknown> {
    return BaseProviderAdapter.prototype.getProviderOptions.call(this, modelId, options);
  }

  /**
   * Anthropic API IDs start with `claude-`. Anchored on purpose:
   * `matchesPattern` is an unanchored match, so it would also accept Bedrock's
   * `us.anthropic.claude-*` IDs, which the Anthropic API rejects.
   */
  supportsModel(modelId: string): boolean {
    return /^claude-/i.test(modelId);
  }
}
