/**
 * OpenAI embeddings for the fixed-size vector columns (fork: CTA).
 *
 * The context graph (`graph_nodes.embedding`) and Nexus memory call Bedrock
 * Titan V2 directly at 512 dimensions. On the CTA cluster there is no Bedrock,
 * so when their model setting names a non-Bedrock model they use OpenAI
 * instead: text-embedding-3 models take a `dimensions` option, so the columns
 * and their indexes stay as they are. Repository embeddings already support
 * OpenAI through `lib/ai-helpers.ts`; this is only for the two direct callers.
 */
import { createOpenAI } from "@ai-sdk/openai"
import { embed } from "ai"
import { Settings } from "@/lib/settings-manager"

/** True for model ids the Bedrock code path handles (Titan, Cohere on Bedrock). */
export function isBedrockEmbeddingModel(modelId: string): boolean {
  return modelId.startsWith("amazon.") || modelId.startsWith("cohere.")
}

/** Scale to unit length, as Titan's `normalize: true` does, for cosine search. */
function normalize(vector: number[]): number[] {
  let sumOfSquares = 0
  for (const value of vector) sumOfSquares += value * value
  const length = Math.sqrt(sumOfSquares)
  return length > 0 ? vector.map((value) => value / length) : vector
}

export async function generateOpenAIEmbedding(
  text: string,
  options: { modelId: string; dimensions: number; abortSignal?: AbortSignal },
): Promise<number[]> {
  const apiKey = await Settings.getOpenAI()
  if (!apiKey) {
    throw new Error("OpenAI API key not configured")
  }
  const result = await embed({
    model: createOpenAI({ apiKey }).embedding(options.modelId),
    value: text,
    providerOptions: { openai: { dimensions: options.dimensions } },
    abortSignal: options.abortSignal,
  })
  const vector = Array.from(result.embedding)
  if (vector.length !== options.dimensions) {
    throw new Error(
      `Expected ${options.dimensions} dimensions from ${options.modelId}, received ${vector.length}`,
    )
  }
  return normalize(vector)
}
