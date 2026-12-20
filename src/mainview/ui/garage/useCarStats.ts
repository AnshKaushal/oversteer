import { useMemo } from "react"
import { getCar } from "../../data/cars"
import { useTuning } from "../../data/tuning"
import { tuneEffects, type TuneEffects } from "../../data/tuningFx"
import { enginePeaks } from "../../physics/vehicle/components/Engine"

/**
 * Single source for a car's displayed numbers: stock peaks (enginePeaks on
 * the unmodified engine, as the Specs board has always shown), tuned
 * effects (tuneEffects, which extends tunedStats), the live tuning, and
 * whether anything deviates from stock.
 */
export function useCarStats(carId: string) {
  const car = getCar(carId)
  const tuning = useTuning(carId)
  const fx: TuneEffects = useMemo(
    () => tuneEffects(car, tuning),
    [car, tuning],
  )
  const peaks = useMemo(
    () => enginePeaks(car.physics.engine),
    [car],
  )
  const modified = Object.values(tuning).some((v) => Math.abs(v - 1) > 0.004)
  return { car, tuning, fx, peaks, modified }
}
