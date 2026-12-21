/**
 * Optional allow-list of the AI providers a deployment uses, from the
 * comma-separated `AI_PROVIDERS` environment variable (e.g.
 * `anthropic,openai,google`).
 *
 * Unset or blank means every provider is enabled, which is upstream's
 * behavior. When set, a provider not on the list is hidden from the admin
 * model screens, skipped by routing, and refused by the provider factory, so
 * a leftover row (e.g. an `amazon-bedrock` model in a deployment with no AWS)
 * fails loudly instead of being tried.
 */
export function providerAllowList(
  raw: string | undefined = process.env.AI_PROVIDERS
): ReadonlySet<string> | null {
  const providers = (raw ?? "")
    .split(",")
    .map((provider) => provider.trim().toLowerCase())
    .filter((provider) => provider.length > 0)
  return providers.length > 0 ? new Set(providers) : null
}

export function isProviderEnabled(
  provider: string,
  allowList: ReadonlySet<string> | null = providerAllowList()
): boolean {
  return allowList === null || allowList.has(provider.trim().toLowerCase())
}
