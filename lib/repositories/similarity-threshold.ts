import { getSetting } from "@/lib/settings-manager"

/**
 * Fork (CTA): callers default to a 0.7 similarity cutoff, tuned for Titan v1.
 * OpenAI's text-embedding-3 models score lower (a good match is about 0.4-0.6),
 * so 0.7 would drop nearly everything. EMBEDDING_MAX_SIMILARITY_THRESHOLD caps
 * whatever a caller asks for; unset (upstream), thresholds pass through.
 */
export async function capSimilarityThreshold(requested: number): Promise<number> {
  const configured = Number.parseFloat(
    (await getSetting("EMBEDDING_MAX_SIMILARITY_THRESHOLD")) ?? "",
  )
  if (!Number.isFinite(configured) || configured <= 0 || configured > 1) {
    return requested
  }
  return Math.min(requested, configured)
}
