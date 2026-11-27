import { createStore, useStore } from "../systems/liveStore"
import type { CarTelemetry } from "../physics/vehicle/Vehicle"
import Dashboard from "./Dashboard"

export const teleStore = createStore<number>(0)
let teleData: CarTelemetry | null = null
export function getTeleData(): CarTelemetry | null {
  return teleData
}
export function setTeleData(v: CarTelemetry | null) {
  teleData = v
}

export function LiveDashboard({
  initial,
  dashStyle,
}: {
  initial: CarTelemetry
  dashStyle: "modern" | "classic" | "single"
}) {
  useStore(teleStore)
  const t = getTeleData()
  return <Dashboard tele={t ?? initial} dashStyle={dashStyle} />
}
