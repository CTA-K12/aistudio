// Fork (CTA): reads a one-line PDF with the packages in the runtime image.
//
// The Dockerfile runs this in the final stage. pdf-parse needs @napi-rs/canvas
// and the pdf.js worker file, which it loads in ways Next's file tracing does
// not see. When one is missing, the import works and every PDF fails later.
// Running it in the build stage proves nothing: the full node_modules is there.
//
// Usage: node check-pdf-runtime.cjs [app directory, default: current]
const { createRequire } = require("node:module")
const path = require("node:path")

const appRequire = createRequire(path.join(path.resolve(process.argv[2] ?? "."), "package.json"))
const EXPECTED = "Runtime check"

function samplePdf() {
  const stream = `BT /F1 18 Tf 20 100 Td (${EXPECTED}) Tj ET`
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]
  let pdf = "%PDF-1.4\n"
  const offsets = objects.map((body, index) => {
    const offset = pdf.length
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
    return offset
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(pdf, "latin1")
}

async function main() {
  const { PDFParse } = appRequire("pdf-parse")
  const parser = new PDFParse({ data: samplePdf() })
  const { text } = await parser.getText()
  await parser.destroy()
  if (!text.includes(EXPECTED)) throw new Error(`Unexpected PDF text: ${JSON.stringify(text)}`)
  process.stdout.write("PDF runtime check passed\n")
}

main().catch((error) => {
  process.stderr.write(`PDF runtime check failed: ${error.stack ?? error}\n`)
  process.exit(1)
})
