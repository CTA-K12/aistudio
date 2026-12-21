/**
 * Claude through Anthropic's own API (provider id `anthropic`), for
 * deployments that do not route Claude through Amazon Bedrock.
 *
 * The key comes from the ANTHROPIC_API_KEY setting (database, then
 * environment fallback; see settings-manager).
 */
import { createAnthropic, type AnthropicProvider } from '@ai-sdk/anthropic';
import { Settings } from '@/lib/settings-manager';
import { ErrorFactories } from '@/lib/error-utils';

/** True when an Anthropic API key is configured. */
export async function isAnthropicConfigured(): Promise<boolean> {
  const apiKey = await Settings.getAnthropic();
  return Boolean(apiKey?.trim());
}

/** AI SDK provider for Claude on the Anthropic API. */
export async function createAnthropicModelProvider(): Promise<AnthropicProvider> {
  const apiKey = (await Settings.getAnthropic())?.trim();
  if (!apiKey) {
    throw ErrorFactories.sysConfigurationError('Anthropic API key not configured');
  }
  return createAnthropic({ apiKey });
}
