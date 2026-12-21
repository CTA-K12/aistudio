/**
 * Which identity provider signs users in.
 *
 * `cognito` (default) is the upstream AWS deployment: Cognito user pool with
 * Google federated behind it. `google` signs in directly against Google
 * Workspace with no Cognito pool, for deployments that do not run on AWS.
 *
 * Edge-safe: imported from `auth.ts` (middleware), so this module must not
 * import `@/lib/logger`, `@aws-sdk/*`, or `node:*`
 * (see docs/guides/edge-runtime-boundaries.md).
 */

export type AuthProviderId = "cognito" | "google"

export function resolveAuthProvider(
  raw: string | undefined = process.env.AUTH_PROVIDER
): AuthProviderId {
  const normalized = (raw ?? "").trim().toLowerCase()
  return normalized === "google" ? "google" : "cognito"
}

/**
 * Google Workspace domains allowed to sign in, from the comma-separated
 * `AUTH_GOOGLE_ALLOWED_DOMAINS`. Lower-cased, blanks dropped.
 */
export function allowedGoogleDomains(
  raw: string | undefined = process.env.AUTH_GOOGLE_ALLOWED_DOMAINS
): string[] {
  return (raw ?? "")
    .split(",")
    .map((domain) => domain.trim().toLowerCase())
    .filter((domain) => domain.length > 0)
}

export type GoogleProfileCheck =
  | { allowed: true }
  | {
      allowed: false
      reason: "no_domains_configured" | "email_unverified" | "domain_not_allowed"
    }

/**
 * Decide whether a Google ID-token profile may sign in.
 *
 * Fails closed: with no domains configured nobody signs in, so a missing
 * setting can never open the app to every Google account. Both the `hd`
 * (hosted domain) claim and the email's domain must be on the list: `hd`
 * proves the account is managed by that Workspace, and the email check stops
 * a managed account whose address is on another domain.
 */
export function checkGoogleProfile(
  profile: { email?: unknown; email_verified?: unknown; hd?: unknown },
  domains: string[]
): GoogleProfileCheck {
  if (domains.length === 0) {
    return { allowed: false, reason: "no_domains_configured" }
  }
  if (profile.email_verified !== true || typeof profile.email !== "string") {
    return { allowed: false, reason: "email_unverified" }
  }
  const hostedDomain = typeof profile.hd === "string" ? profile.hd.toLowerCase() : ""
  const emailDomain = profile.email.split("@").pop()?.toLowerCase() ?? ""
  if (!domains.includes(hostedDomain) || !domains.includes(emailDomain)) {
    return { allowed: false, reason: "domain_not_allowed" }
  }
  return { allowed: true }
}
