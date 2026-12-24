/**
 * Fork (CTA): reads scanned pages and images on this server.
 *
 * Tesseract does the reading; Poppler's pdftoppm turns PDF pages into pictures
 * first. Both come from the runtime image (see the Dockerfile). Nothing is sent
 * anywhere, so the text can be checked for personal identifiers before any AI
 * vendor sees it. Handwriting and very poor scans come out badly or not at all.
 */
import { execFile } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { promisify } from "node:util"
import { PermanentContentProcessingError } from "../../lambdas/unified-content-processor/lifecycle"
import { extractPdfText } from "../../../lib/repositories/content-platform/pdf-processing"

const run = promisify(execFile)

/** The parts of a Textract LINE block upstream's processor reads. */
export interface OcrLineBlock {
  BlockType: "LINE"
  Text: string
  Page: number
  Geometry: {
    BoundingBox: { Left: number; Top: number; Width: number; Height: number }
  }
}

/** At a few seconds a page, this stays inside upstream's one-hour OCR limit. */
export const MAX_SCANNED_PAGES = 500
/** Long side of a rendered page: about 250 dpi for letter paper. */
const PAGE_PIXELS = 2800
const COMMAND_TIMEOUT_MS = 120_000
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024
/** Below this average (0-100) a "line" is usually texture in a photo. */
const MIN_LINE_CONFIDENCE = 40

async function runTool(command: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run(command, args, {
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT_BYTES,
      env: { ...process.env, OMP_THREAD_LIMIT: "1" },
    })
    return stdout
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new PermanentContentProcessingError(
        "OCR_NOT_INSTALLED",
        `Scanned pages cannot be read: ${command} is not installed on this server`,
      )
    }
    throw error
  }
}

interface OcrWord {
  text: string
  confidence: number
  left: number
  top: number
  right: number
  bottom: number
}

function lineBlock(
  words: OcrWord[],
  page: number,
  width: number,
  height: number,
): OcrLineBlock[] {
  const confidence =
    words.reduce((sum, word) => sum + word.confidence, 0) / words.length
  if (confidence < MIN_LINE_CONFIDENCE) return []
  const left = Math.min(...words.map((word) => word.left))
  const top = Math.min(...words.map((word) => word.top))
  const right = Math.max(...words.map((word) => word.right))
  const bottom = Math.max(...words.map((word) => word.bottom))
  return [
    {
      BlockType: "LINE",
      Text: words.map((word) => word.text).join(" "),
      Page: page,
      Geometry: {
        BoundingBox: {
          Left: left / width,
          Top: top / height,
          Width: (right - left) / width,
          Height: (bottom - top) / height,
        },
      },
    },
  ]
}

/**
 * Tesseract's TSV: one row per page (level 1) through word (level 5). Columns:
 * level page block paragraph line word left top width height confidence text.
 */
export function linesFromTsv(tsv: string, page: number): OcrLineBlock[] {
  let width = 1
  let height = 1
  const lines = new Map<string, OcrWord[]>()
  for (const row of tsv.split("\n")) {
    const cells = row.split("\t")
    const [left, top, wide, high] = cells.slice(6, 10).map(Number)
    if (cells[0] === "1") {
      width = wide || 1
      height = high || 1
    }
    const text = cells.slice(11).join(" ").trim()
    if (cells[0] !== "5" || !text) continue
    const key = cells.slice(2, 5).join(".")
    const words = lines.get(key) ?? []
    words.push({
      text,
      confidence: Number(cells[10]),
      left,
      top,
      right: left + wide,
      bottom: top + high,
    })
    lines.set(key, words)
  }
  return [...lines.values()].flatMap((words) =>
    lineBlock(words, page, width, height),
  )
}

async function readPicture(file: string, page: number): Promise<OcrLineBlock[]> {
  // --psm 1: find the page's orientation too, for pages scanned sideways.
  const tsv = await runTool("tesseract", [file, "stdout", "-l", "eng", "--psm", "1", "tsv"])
  return linesFromTsv(tsv, page)
}

async function readScannedPages(
  bytes: Uint8Array,
  directory: string,
): Promise<OcrLineBlock[]> {
  // A copy: the PDF parser takes ownership of the buffer it is given.
  const { needsOcrPages } = await extractPdfText(Uint8Array.from(bytes))
  if (needsOcrPages.length > MAX_SCANNED_PAGES) {
    throw new PermanentContentProcessingError(
      "TOO_MANY_SCANNED_PAGES",
      `This PDF has ${needsOcrPages.length} scanned pages; the limit is ${MAX_SCANNED_PAGES}. Split it into smaller files.`,
    )
  }
  const source = path.join(directory, "source.pdf")
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- inside a directory mkdtemp just made
  await writeFile(source, bytes)
  const blocks: OcrLineBlock[] = []
  for (const page of needsOcrPages) {
    const picture = path.join(directory, "page")
    const number = String(page)
    // Raw grayscale: writing PNG takes many times longer than reading the page.
    await runTool("pdftoppm", [
      "-f", number, "-l", number, "-singlefile",
      "-gray", "-scale-to", String(PAGE_PIXELS),
      source, picture,
    ])
    blocks.push(...(await readPicture(`${picture}.pgm`, page)))
  }
  return blocks
}

/** Text lines of an image, or of a PDF's pages that have no text of their own. */
export async function readScannedText(bytes: Uint8Array): Promise<OcrLineBlock[]> {
  const directory = await mkdtemp(path.join(tmpdir(), "ocr-"))
  try {
    if (Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-") {
      return await readScannedPages(bytes, directory)
    }
    const picture = path.join(directory, "image")
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- inside a directory mkdtemp just made
    await writeFile(picture, bytes)
    return await readPicture(picture, 1)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}
