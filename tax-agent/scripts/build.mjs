// Builds the tax agent.
//
//   node scripts/build.mjs          dist/nizmo-tax-agent.cjs: one file, runs with `node`
//   node scripts/build.mjs --exe    dist/nizmo-tax-agent.exe as well: a single executable
//                                   with Node inside, built on Windows by the Tax agent
//                                   workflow, as the fingerprint agent's is.
//
// What drives Microsoft Edge, playwright-core, reads files of its own, so it
// isn't put inside: it goes beside the program, in node_modules
// (src/edge.ts, and the workflow's Package step).
import { build } from "esbuild"
import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const dist = join(root, "dist")
mkdirSync(dist, { recursive: true })

const bundle = join(dist, "nizmo-tax-agent.cjs")
await build({
    entryPoints: [join(root, "src", "main.ts")],
    bundle: true,
    platform: "node",
    target: "node22",
    format: "cjs",
    outfile: bundle,
    external: ["playwright-core"],
    legalComments: "none",
})
console.log(`built ${bundle}`)

if (process.argv.includes("--exe")) {
    const exe = join(dist, process.platform === "win32" ? "nizmo-tax-agent.exe" : "nizmo-tax-agent")
    const blob = join(dist, "sea-prep.blob")
    const seaConfig = join(dist, "sea-config.json")
    writeFileSync(seaConfig, JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true, useCodeCache: false }))
    execFileSync(process.execPath, ["--experimental-sea-config", seaConfig], { stdio: "inherit" })
    copyFileSync(process.execPath, exe)
    const postject = join(root, "node_modules", "postject", "dist", "cli.js")
    execFileSync(process.execPath, [postject, exe, "NODE_SEA_BLOB", blob, "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"], { stdio: "inherit" })
    console.log(`built ${exe} (${Math.round(readFileSync(exe).length / 1e6)} MB)`)
}
