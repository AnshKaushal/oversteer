import { useEffect } from "react"
import { dyno } from "../../systems/dyno"

/**
 * While the dyno view is open, stream the pad triggers (RT/LT) into the
 * dyno pedals. D-pad/stick navigation, A/B and bumpers are handled by
 * useMenuGamepadNav in GarageScene (bumpers shift gears there).
 */
export function useDynoPad(active: boolean) {
  useEffect(() => {
    if (!active) return undefined
    let raf = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const pad = Array.from(navigator.getGamepads?.() ?? []).find(
        (p) => p?.connected && p.mapping === "standard",
      )
      if (!pad) return
      dyno.setPad(pad.buttons[7]?.value ?? 0, pad.buttons[6]?.value ?? 0)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      dyno.setPad(0, 0)
    }
  }, [active])
}
