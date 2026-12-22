// Fork (CTA): bundle the cluster content worker (infra/cluster/content-worker).
//
// The bundle holds upstream's unified-content-processor and embedding-generator
// Lambdas, unchanged, with their AWS clients swapped for the stand-ins in
// infra/cluster/content-worker/shims. Output: .next/standalone/content-worker-bundle.cjs
// (copied into the image beside the voice and collab bundles), or --outfile <path>.
//
// pdf-parse and sharp stay external, as in upstream's Lambda bundling: pdf-parse
// breaks when inlined and sharp is native. Both must exist in the runtime
// node_modules; the Dockerfile checks for them.
import { build } from "esbuild"
import { mkdir } from "node:fs/promises"
import { builtinModules } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __filename = fileURLToPath(import.meta.url)
const repoRoot = path.resolve(path.dirname(__filename), "..")
const workerDir = path.join(repoRoot, "infra/cluster/content-worker")
const shimDir = path.join(workerDir, "shims")

const outfileArg = process.argv.indexOf("--outfile")
const outfile =
  outfileArg > 0
    ? path.resolve(process.argv[outfileArg + 1])
    : path.join(repoRoot, ".next/standalone/content-worker-bundle.cjs")

export const RUNTIME_EXTERNALS = ["pdf-parse", "sharp"]

const allowedExternalImports = new Set([
  ...builtinModules,
  ...builtinModules.map((moduleName) => `node:${moduleName}`),
  ...RUNTIME_EXTERNALS,
])

const shim = (name) => path.join(shimDir, name)

// Upstream's embedding Lambda reads database credentials from Secrets Manager
// in its own db-client module; the worker swaps in one that uses DATABASE_URL.
const embeddingDbClient = {
  name: "content-worker-embedding-db-client",
  setup(pluginBuild) {
    const lambdaDir = path.join(repoRoot, "infra/lambdas/embedding-generator")
    pluginBuild.onResolve({ filter: /^\.\/db-client$/ }, (args) =>
      path.resolve(args.resolveDir) === lambdaDir
        ? { path: shim("embedding-db-client.ts") }
        : undefined,
    )
  },
}

// eslint-disable-next-line security/detect-non-literal-fs-filename -- build output path from this script or its --outfile argument
await mkdir(path.dirname(outfile), { recursive: true })

const result = await build({
  entryPoints: [path.join(workerDir, "worker.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  tsconfig: path.join(repoRoot, "tsconfig.json"),
  external: RUNTIME_EXTERNALS,
  alias: {
    "@aws-sdk/client-sqs": shim("client-sqs.ts"),
    "@aws-sdk/client-secrets-manager": shim("client-secrets-manager.ts"),
    "@aws-sdk/client-cloudwatch": shim("client-cloudwatch.ts"),
    "@aws-sdk/client-textract": shim("client-textract.ts"),
    "@aws-sdk/client-bedrock-runtime": shim("client-bedrock-runtime.ts"),
    "@aws-sdk/client-bedrock-data-automation-runtime": shim(
      "client-bedrock-data-automation-runtime.ts",
    ),
    "server-only": shim("server-only.ts"),
  },
  plugins: [embeddingDbClient],
  metafile: true,
  logLevel: "warning",
})

const runtimeExternalImports = [
  ...new Set(
    Object.values(result.metafile.outputs)
      .flatMap((output) => output.imports)
      .filter((entry) => entry.external)
      .map((entry) => entry.path)
      .filter((entry) => !allowedExternalImports.has(entry)),
  ),
].sort()

if (runtimeExternalImports.length > 0) {
  console.error(
    `[content-worker-bundle] Unexpected runtime externals: ${runtimeExternalImports.join(", ")}`,
  )
  process.exit(1)
}

console.log(
  `[content-worker-bundle] Wrote ${path.relative(repoRoot, outfile)} (runtime externals: ${RUNTIME_EXTERNALS.join(", ")})`,
)
