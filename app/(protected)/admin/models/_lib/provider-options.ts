import { isProviderEnabled } from "@/lib/ai/enabled-providers"

export interface ProviderOption {
  value: string
  label: string
}

/** Every provider the model admin knows about, for select dropdowns. */
export const PROVIDER_OPTIONS = [
  { value: "openai", label: "OpenAI" },
  { value: "azure", label: "Azure OpenAI" },
  { value: "amazon-bedrock", label: "Amazon Bedrock" },
  { value: "anthropic", label: "Anthropic" },
  { value: "google", label: "Google AI" },
  { value: "google-vertex", label: "Google Vertex AI" },
] as const satisfies readonly ProviderOption[]

/** The provider options this deployment enables (`AI_PROVIDERS`). Server-only. */
export function enabledProviderOptions(): ProviderOption[] {
  return PROVIDER_OPTIONS.filter((option) => isProviderEnabled(option.value))
}

/**
 * Options for editing one model: the enabled list, plus the model's current
 * provider when it is not enabled, so the form still shows what the row holds.
 */
export function providerOptionsFor(
  options: readonly ProviderOption[],
  currentProvider: string
): readonly ProviderOption[] {
  if (!currentProvider || options.some((option) => option.value === currentProvider)) {
    return options
  }
  return [...options, { value: currentProvider, label: `${currentProvider} (not enabled)` }]
}
