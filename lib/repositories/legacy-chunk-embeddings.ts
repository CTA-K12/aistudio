import "server-only";

/**
 * Embed a repository item's chunks in the app (fork: CTA).
 *
 * Upstream embeds legacy repository chunks only in the `embedding-generator`
 * Lambda (SQS + Bedrock), which the CTA cluster doesn't have, so chunks were
 * saved without embeddings and only keyword search could find them. This
 * fills in every chunk of an item whose `embedding` is still NULL, using the
 * configured repository embedding model (`EMBEDDING_MODEL_*` settings).
 *
 * Failures are logged and swallowed: the item stays saved and keyword search
 * still finds it; a later call fills the gaps.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { generateEmbeddings } from "@/lib/ai-helpers";
import { executeQuery, repositoryItemChunks } from "@/lib/db/drizzle-client";
import { createLogger } from "@/lib/logger";

/**
 * Input cap per chunk. text-embedding-3 models take up to 8,191 tokens; about
 * 24,000 characters of English stays under that. Legacy text items are stored
 * as a single chunk, so a long one is embedded from its beginning only.
 */
export const MAX_EMBEDDING_INPUT_CHARS = 24_000;

export async function embedRepositoryItemChunks(itemId: number): Promise<number> {
  const log = createLogger({ module: "legacy-chunk-embeddings" });
  try {
    const chunks = await executeQuery(
      (db) =>
        db
          .select({ id: repositoryItemChunks.id, content: repositoryItemChunks.content })
          .from(repositoryItemChunks)
          .where(
            and(
              eq(repositoryItemChunks.itemId, itemId),
              isNull(repositoryItemChunks.embedding),
            ),
          )
          .orderBy(asc(repositoryItemChunks.chunkIndex)),
      "legacyChunkEmbeddings.loadChunks",
    );
    const pending = chunks.filter((chunk) => chunk.content.trim() !== "");
    if (pending.length === 0) return 0;

    const embeddings = await generateEmbeddings(
      pending.map((chunk) => chunk.content.slice(0, MAX_EMBEDDING_INPUT_CHARS)),
    );

    for (const [index, chunk] of pending.entries()) {
      await executeQuery(
        (db) =>
          db
            .update(repositoryItemChunks)
            .set({ embedding: embeddings[index] })
            .where(eq(repositoryItemChunks.id, chunk.id)),
        "legacyChunkEmbeddings.saveEmbedding",
      );
    }
    log.info("Embedded repository item chunks", { itemId, chunks: pending.length });
    return pending.length;
  } catch (error) {
    log.warn("Embedding repository item chunks failed; keyword search still works", {
      itemId,
      error: error instanceof Error ? error.message : String(error),
    });
    return 0;
  }
}
