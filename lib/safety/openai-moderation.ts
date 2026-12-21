/**
 * OpenAI moderation check (fork: MESD). The moderation endpoint is free with
 * any OpenAI API key and returns per-category flags for text.
 *
 * It runs AFTER the local personal-identifier gate (local-pii-gate.ts), so
 * text with an SSN or a contact list is never sent here either.
 *
 * Only some categories block. The endpoint's flags are sensitive, and staff
 * legitimately discuss hard topics: a counselor asking how to respond to a
 * student's self-harm disclosure, a threat-assessment team reviewing a
 * threatening note. Those flag "self-harm" and "violence"/"harassment" and
 * must still go through. The default blocking set is content nobody at a
 * school needs an AI to produce; everything else flagged is only logged
 * (category names only, never the text). Set SAFETY_MODERATION_BLOCK_CATEGORIES
 * to change it.
 *
 * Fails open: a timeout, an HTTP error or a missing key allows the text and
 * logs a warning. The local gate does not depend on this check.
 */

import { createHash } from "node:crypto";
import { createLogger } from "@/lib/logger";
import { Settings } from "@/lib/settings-manager";

export const DEFAULT_MODERATION_BLOCK_CATEGORIES = [
  "sexual/minors",
  "self-harm/instructions",
  "illicit/violent",
] as const;

const MODERATION_URL = "https://api.openai.com/v1/moderations";
const MODERATION_MODEL = "omni-moderation-latest";
const TIMEOUT_MS = 3000;
/** Long text goes as several inputs in one call; past this much it is not checked. */
const CHUNK_CHARS = 8000;
const MAX_CHUNKS = 8;
const CACHE_TTL_MS = 60_000;
const CACHE_MAX = 200;

export interface ModerationOutcome {
  /** False only when a blocking category was flagged. */
  allowed: boolean;
  /** Flagged categories that block. */
  blockedCategories: string[];
  /** Every flagged category, blocking or not (for logs). */
  flaggedCategories: string[];
  /** True when the check could not run and the text was allowed anyway. */
  degraded: boolean;
}

interface ModerationResponse {
  results?: Array<{ flagged?: boolean; categories?: Record<string, boolean> }>;
}

export function moderationBlockCategories(
  raw: string | undefined = process.env.SAFETY_MODERATION_BLOCK_CATEGORIES,
): Set<string> {
  if (raw === undefined || !raw.trim()) return new Set(DEFAULT_MODERATION_BLOCK_CATEGORIES);
  return new Set(
    raw
      .split(",")
      .map((category) => category.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** The categories flagged in a moderation response, and which of them block. */
export function evaluateModerationResponse(
  body: ModerationResponse,
  blocking: Set<string>,
): Pick<ModerationOutcome, "allowed" | "blockedCategories" | "flaggedCategories"> {
  const flagged = new Set<string>();
  for (const result of body.results ?? []) {
    for (const [category, isFlagged] of Object.entries(result.categories ?? {})) {
      if (isFlagged === true) flagged.add(category);
    }
  }
  const flaggedCategories = [...flagged].sort();
  const blockedCategories = flaggedCategories.filter((category) => blocking.has(category));
  return { allowed: blockedCategories.length === 0, blockedCategories, flaggedCategories };
}

export function moderationChunks(text: string): string[] {
  const chunks: string[] = [];
  for (let start = 0; start < text.length && chunks.length < MAX_CHUNKS; start += CHUNK_CHARS) {
    chunks.push(text.slice(start, start + CHUNK_CHARS));
  }
  return chunks;
}

const cache = new Map<string, { at: number; outcome: ModerationOutcome }>();

function cacheKey(text: string, blocking: Set<string>): string {
  return createHash("sha256")
    .update([...blocking].sort().join(","))
    .update("\u0000")
    .update(text)
    .digest("hex");
}

function remember(key: string, outcome: ModerationOutcome): void {
  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), outcome });
}

export function clearModerationCache(): void {
  cache.clear();
}

const log = createLogger({ module: "OpenAIModeration" });

function degraded(reason: string, detail?: Record<string, unknown>): ModerationOutcome {
  log.warn("Moderation check skipped; text allowed", { reason, ...detail });
  return { allowed: true, blockedCategories: [], flaggedCategories: [], degraded: true };
}

export async function moderateText(
  text: string,
  options: { fetchImpl?: typeof fetch; apiKey?: string | null } = {},
): Promise<ModerationOutcome> {
  const blocking = moderationBlockCategories();
  const key = cacheKey(text, blocking);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.outcome;

  const apiKey = options.apiKey === undefined ? await Settings.getOpenAI() : options.apiKey;
  if (!apiKey?.trim()) return degraded("no_openai_key");

  const chunks = moderationChunks(text);
  if (text.length > CHUNK_CHARS * MAX_CHUNKS) {
    log.warn("Moderation checked only the start of a long text", {
      checkedChars: CHUNK_CHARS * MAX_CHUNKS,
      totalChars: text.length,
    });
  }

  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(MODERATION_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey.trim()}` },
      body: JSON.stringify({ model: MODERATION_MODEL, input: chunks }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    return degraded("request_failed", { error: error instanceof Error ? error.name : String(error) });
  }
  if (!response.ok) return degraded("http_error", { status: response.status });

  let body: ModerationResponse;
  try {
    body = (await response.json()) as ModerationResponse;
  } catch {
    return degraded("bad_response");
  }

  const outcome: ModerationOutcome = { ...evaluateModerationResponse(body, blocking), degraded: false };
  if (outcome.flaggedCategories.length > 0) {
    log.info("Moderation flagged text", {
      flagged: outcome.flaggedCategories,
      blocked: outcome.blockedCategories,
    });
  }
  remember(key, outcome);
  return outcome;
}
