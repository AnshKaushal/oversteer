import { hasCar, registerSuite, type CheckResult } from "./lib/harness"

// The scenario runs at import time and needs CAR=<id>; only load it when set
// so a bare `bun test` registers a skip instead of crashing in activeCar().
let results: CheckResult[] = []
if (hasCar) {
  results = (await import("./wheel-dynamics.scenario.ts")).results
}
registerSuite("wheel-dynamics", results, { requiresCar: true })
