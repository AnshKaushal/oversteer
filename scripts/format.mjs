#!/usr/bin/env node
/**
 * format.mjs — run Prettier over the source tree.
 *
 * Same shape as strip-comments.mjs: walks the given paths, processes files
 * with the chosen extensions, prints one line per changed file and a summary.
 *
 * Prettier is looked up in this order:
 *   1. the project's node_modules
 *   2. the VS Code "Prettier" extension's bundled copy (~/.vscode/extensions)
 * If neither exists it stops and tells you how to install it. It never
 * installs anything itself.
 *
 * Config: the project's Prettier config / .editorconfig is used when present.
 * Without one, it falls back to the style this repo already uses
 * (no semicolons; everything else Prettier defaults). .prettierignore is honoured.
 *
 * Usage:
 *   node scripts/format.mjs [paths...] [options]
 *
 * Options:
 *   --ext=ts,tsx,css    comma-separated extensions to process
 *                       (default: ts,tsx,js,jsx,mjs,css)
 *   --dry-run           report which files would change, write nothing
 *   --check             like --dry-run, but exit 1 if any file would change
 *   --backup            keep a .bak copy of every modified file
 *   --semi              fallback style uses semicolons (only without a config)
 *   -h, --help          show this help
 *
 * Examples:
 *   node scripts/format.mjs --dry-run
 *   node scripts/format.mjs src --ext=ts,tsx
 *   node scripts/format.mjs src/mainview/systems/temporalUpscale.ts
 */

import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from "node:fs"
import { join, extname, basename, resolve } from "node:path"
import { homedir } from "node:os"
import { pathToFileURL } from "node:url"

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "graphify-out",
  ".hutch",
  ".cottontail-tmp",
])
const SKIP_FILES = new Set(["bun.lock", "pnpm-lock.yaml", "package-lock.json"])

async function loadPrettier() {
  const candidates = [resolve("node_modules/prettier/index.mjs")]
  const extDir = join(homedir(), ".vscode", "extensions")
  if (existsSync(extDir)) {
    for (const e of readdirSync(extDir).sort().reverse()) {
      if (e.startsWith("esbenp.prettier-vscode"))
        candidates.push(join(extDir, e, "node_modules", "prettier", "index.mjs"))
    }
  }
  for (const c of candidates) {
    if (!existsSync(c)) continue
    try {
      const mod = await import(pathToFileURL(c).href)
      return { prettier: mod.default ?? mod, from: c }
    } catch {
      /* try the next one */
    }
  }
  console.error(
    "Prettier not found. Install it with one of:\n  bun add -d prettier\n  npm i -D prettier",
  )
  process.exit(1)
}

function walk(dir, files = []) {
  for (const e of readdirSync(dir)) {
    if (SKIP_DIRS.has(e)) continue
    const p = join(dir, e)
    const st = statSync(p)
    if (st.isDirectory()) walk(p, files)
    else files.push(p)
  }
  return files
}

function printHelp() {
  console.log(`Usage: node scripts/format.mjs [paths...] [options]

Runs Prettier over the source tree (project config if present, else the
repo's no-semicolon style).

Options:
  --ext=ts,tsx,css  extensions to process (default: ts,tsx,js,jsx,mjs,css)
  --dry-run         report what would change, write nothing
  --check           like --dry-run, exit 1 if anything would change
  --backup          keep a .bak copy of every modified file
  --semi            fallback style uses semicolons (only without a config)
  -h, --help        show this help`)
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes("-h") || args.includes("--help")) {
    printHelp()
    return
  }
  let exts = ["ts", "tsx", "js", "jsx", "mjs", "css"]
  let dryRun = false
  let check = false
  let backup = false
  let semi = false
  const paths = []
  for (const a of args) {
    if (a.startsWith("--ext="))
      exts = a
        .slice(6)
        .split(",")
        .map((s) => s.replace(/^\./, ""))
    else if (a === "--dry-run") dryRun = true
    else if (a === "--check") {
      check = true
      dryRun = true
    } else if (a === "--backup") backup = true
    else if (a === "--semi") semi = true
    else if (a.startsWith("-")) {
      console.error(`Unknown option: ${a}`)
      process.exit(1)
    } else paths.push(a)
  }
  if (paths.length === 0) paths.push("src", "scripts")

  const { prettier, from } = await loadPrettier()
  console.log(`Using prettier ${prettier.version} (${from})`)

  const SELF = basename(process.argv[1])
  let files = []
  for (const p of paths) {
    if (!existsSync(p)) {
      console.error(`Path not found: ${p}`)
      process.exit(1)
    }
    const st = statSync(p)
    if (st.isDirectory()) walk(p, files)
    else files.push(p)
  }
  files = files.filter(
    (f) =>
      exts.includes(extname(f).replace(/^\./, "")) &&
      !SKIP_FILES.has(basename(f)) &&
      basename(f) !== SELF,
  )

  let changed = 0
  let failed = 0
  let ignored = 0
  for (const f of files) {
    const abs = resolve(f)
    const info = await prettier.getFileInfo(abs, { ignorePath: ".prettierignore" })
    if (info.ignored || !info.inferredParser) {
      ignored++
      continue
    }
    const src = readFileSync(abs, "utf8")
    const found = await prettier.resolveConfig(abs, { editorconfig: true })
    const options = { ...(found ?? { semi }), filepath: abs }
    let out
    try {
      out = await prettier.format(src, options)
    } catch (e) {
      failed++
      console.error(`${f}: ${String(e.message ?? e).split("\n")[0]}`)
      continue
    }
    if (out === src) continue
    changed++
    console.log(`${f}`)
    if (!dryRun) {
      if (backup) writeFileSync(abs + ".bak", src)
      writeFileSync(abs, out)
    }
  }
  console.log(
    `\n${dryRun ? "Would format" : "Formatted"} ${changed} of ${files.length - ignored} files` +
      (ignored ? ` (${ignored} ignored)` : "") +
      (failed ? `, ${failed} failed to parse` : "") +
      ".",
  )
  if (failed || (check && changed > 0)) process.exit(1)
}

main()
