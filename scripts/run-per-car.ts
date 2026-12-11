import { tmpdir } from "node:os"
import { join } from "node:path"
import { CARS } from "./lib/cars"

const KNOWN_PATH = new URL("./known-failures.json", import.meta.url).pathname
const known: Record<string, Record<string, string[]>> = (await Bun.file(
  KNOWN_PATH,
).exists())
  ? await Bun.file(KNOWN_PATH).json()
  : {}

const args = process.argv.slice(2)
const script = args.find((a) => !a.startsWith("--"))
if (!script) {
  console.error(
    "usage: bun scripts/run-per-car.ts <tests/<suite>.test.ts> [--only a,b] [--verbose] [--record]",
  )
  process.exit(2)
}
const verbose = args.includes("--verbose")
const record = args.includes("--record")
const key = script.split("/").pop()!
const recorded: Record<string, string[]> = {}
const onlyIdx = args.indexOf("--only")
const only = onlyIdx >= 0 ? new Set(args[onlyIdx + 1].split(",")) : null

function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
}

// Failing test names from the junit report (testcase name = check name).
async function junitFailures(xmlPath: string): Promise<string[]> {
  const file = Bun.file(xmlPath)
  if (!(await file.exists())) return []
  const xml = await file.text()
  return [
    ...new Set(
      [...xml.matchAll(/<testcase name="([^"]*)"[^>]*>\s*<failure/g)].map((m) =>
        decodeXml(m[1]),
      ),
    ),
  ]
}

// Fallback: `(fail) <suite> > <check name> [x ms]` lines on stdout.
function consoleFailures(text: string): string[] {
  const names: string[] = []
  for (const line of text.split("\n")) {
    if (!line.includes("(fail)")) continue
    const m = line.match(/\(fail\)\s+.*?> (.+?) \[[^\]]*\]\s*$/)
    if (m) names.push(m[1].trim())
  }
  return [...new Set(names)]
}

let failed = 0
for (const def of CARS) {
  if (only && !only.has(def.id)) continue
  const t0 = performance.now()
  const xmlPath = join(tmpdir(), `oversteer-${process.pid}-${def.id}.xml`)
  const p = Bun.spawn(
    ["bun", "test", script, "--reporter=junit", `--reporter-outfile=${xmlPath}`],
    {
      env: { ...process.env, CAR: def.id },
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const [out, err] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ])
  const code = await p.exited
  const text = out + err
  let failed_checks = await junitFailures(xmlPath)
  if (failed_checks.length === 0) failed_checks = consoleFailures(text)
  await Bun.file(xmlPath).delete().catch(() => {})
  const crashed = code !== 0 && failed_checks.length === 0
  const knownHere = new Set(known[key]?.[def.id] ?? [])
  const fresh = failed_checks.filter((n) => !knownHere.has(n))
  const secs = ((performance.now() - t0) / 1000).toFixed(1)
  recorded[def.id] = failed_checks
  const status =
    code === 0 ? "PASS" : crashed || fresh.length ? "FAIL" : "KNOWN"
  console.log(
    `${status} | ${def.id} | ${secs}s | ${failed_checks.length} failing, ${fresh.length} new`,
  )
  if (crashed) {
    failed++
    console.log("    crashed: " + text.trim().split("\n").slice(-3).join(" / "))
  } else if (fresh.length) {
    failed++
    for (const n of fresh) console.log("    NEW FAIL | " + n)
  }
  if (verbose) console.log(text)
}
if (record) {
  // Merge, don't replace: --only subsets and crashed cars must not erase
  // recorded failures for cars that weren't run this time.
  known[key] = { ...known[key], ...recorded }
  await Bun.write(KNOWN_PATH, JSON.stringify(known, null, 2) + "\n")
  console.log(`recorded ${key} in known-failures.json`)
  process.exit(0)
}
console.log(`\n${failed} car(s) with new failures in ${script}`)
process.exit(failed ? 1 : 0)
