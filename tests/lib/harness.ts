import { describe, expect, test } from "bun:test"

export interface CheckResult {
  name: string
  ok: boolean
  detail: string
}

export interface Recorder {
  results: CheckResult[]
  check: (name: string, ok: boolean, detail?: unknown) => void
}

function formatDetail(detail?: unknown): string {
  if (detail === undefined || detail === null) return ""
  if (typeof detail === "string") return detail
  if (
    typeof detail === "number" ||
    typeof detail === "boolean" ||
    typeof detail === "bigint"
  ) {
    return String(detail)
  }
  try {
    return JSON.stringify(detail)
  } catch {
    return String(detail)
  }
}

/**
 * Records check outcomes during a scenario instead of printing/counting
 * inline. Call `registerSuite` once at the end of the file to turn every
 * recorded check into a bun:test test.
 */
export function createRecorder(): Recorder {
  const results: CheckResult[] = []
  const check = (name: string, ok: boolean, detail?: unknown) => {
    results.push({ name, ok, detail: formatDetail(detail) })
  }
  return { results, check }
}

export const hasCar = !!process.env.CAR

/**
 * Register one bun:test test per recorded check.
 *
 * With `requiresCar`, a run without CAR=<id> registers a single visible
 * skip instead of the checks (the wrapper only loads the scenario module
 * when CAR is set, so `results` is empty here).
 */
export function registerSuite(
  name: string,
  results: CheckResult[],
  opts: { requiresCar?: boolean } = {},
) {
  describe(name, () => {
    if (opts.requiresCar && !hasCar) {
      test.skip(`${name} — set CAR=<id> or use scripts/run-per-car.ts`, () => {})
      return
    }
    for (const r of results) {
      test(r.name, () => {
        expect(r.ok, r.detail || r.name).toBe(true)
      })
    }
  })
}
