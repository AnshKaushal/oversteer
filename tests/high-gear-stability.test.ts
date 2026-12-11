import { hasCar, registerSuite, type CheckResult } from "./lib/harness"

// The scenario runs at import time and needs CAR=<id>; only load it when set
// so a bare `bun test` registers a skip instead of crashing in activeCar().
let results: CheckResult[] = []
if (hasCar) {
  results = (await import("./high-gear-stability.scenario.ts")).results
}
registerSuite("high-gear-stability", results, { requiresCar: true })
