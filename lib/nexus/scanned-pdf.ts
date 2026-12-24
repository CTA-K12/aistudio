import "server-only";

/**
 * Whether a PDF had pages that needed OCR (fork: CTA). The content worker
 * records it on the document's artifact (`ocrPageCount`).
 */
import { eq } from "drizzle-orm";
import { executeQuery } from "@/lib/db/drizzle-client";
import { repositoryArtifacts } from "@/lib/db/schema";

export async function pdfHasScannedPages(itemVersionId: string): Promise<boolean> {
  const rows = await executeQuery(
    (db) =>
      db
        .select({ metadata: repositoryArtifacts.metadata })
        .from(repositoryArtifacts)
        .where(eq(repositoryArtifacts.itemVersionId, itemVersionId)),
    "nexus.pdfHasScannedPages",
  );
  return rows.some((row) => Number(row.metadata.ocrPageCount ?? 0) > 0);
}
