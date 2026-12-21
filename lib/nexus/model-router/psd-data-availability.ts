import type { NexusClassifierDecision } from "./types"

/**
 * Whether this deployment has the "PSD Data" specialist at all: Peninsula's
 * student-information-system connector. `NEXUS_PSD_DATA_ENABLED=false` turns
 * the route off; unset or anything else keeps upstream's behavior.
 *
 * Without it, upstream fails a `psd-data` turn closed with "PSD Data is not
 * configured", and the classifier sends ordinary wording there ("attendance",
 * "enrollment", "student data", "gradebook"), so a request like "draft a
 * newsletter blurb about improving attendance" errors instead of answering.
 */
export function psdDataEnabled(raw: string | undefined = process.env.NEXUS_PSD_DATA_ENABLED): boolean {
  return (raw ?? "").trim().toLowerCase() !== "false"
}

/** Re-route a `psd-data` decision to ordinary chat when the route is off. */
export function withoutDisabledPsdData(
  decision: NexusClassifierDecision,
  enabled: boolean = psdDataEnabled()
): NexusClassifierDecision {
  if (enabled || decision.intent !== "psd-data") return decision
  return {
    ...decision,
    intent: "general",
    reasonCodes: [...decision.reasonCodes, "psd_data_disabled"],
  }
}
