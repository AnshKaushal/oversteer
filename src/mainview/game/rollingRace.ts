import type { Rival } from "./spawnField"

export interface RollingRaceInput {
  toggleAbsPressed: boolean
}

interface PlayerBody {
  translation(): { x: number; y: number; z: number }
  rotation(): { x: number; y: number; z: number; w: number }
}

type Phase = "idle" | "count" | "race"

const COUNT_S = 3
const MAX_GAP = 300
const HINT_HOLD = 0.35
const FULL_POTENTIAL_KMH = 1e9

/**
 * Drag setup (absolute Tuning values) applied to the OPPONENT for
 * the countdown and the race: max power, shortest final drive for
 * acceleration, max grip, full diff lock, minimum downforce/drag.
 * The player's car is never modified — it races on its own settings.
 */
export const DRAG_TUNING = {
  power: 1.3,
  gearing: 1.15,
  gripBias: 1.05,
  diffLock: 2,
  downforce: 0.5,
}

export interface RollingRaceHooks {
  onStart?: (opp: Rival) => void
  onEnd?: (opp: Rival) => void
}

function fwdOf(q: { x: number; y: number; z: number; w: number }) {
  const x = -2 * (q.x * q.z + q.w * q.y)
  const z = -(1 - 2 * (q.x * q.x + q.y * q.y))
  return { x, z }
}

export class RollingRace {
  private phase: Phase = "idle"
  private opp: Rival | null = null
  private count = 0
  private hintHold = 0
  private hintCar: Rival | null = null
  private saved: {
    cruise: number | undefined
    aggression: number
    reaction: number
  } | null = null
  private resultT = 0
  private readonly el: HTMLDivElement
  private lastText = ""

  constructor(private readonly hooks: RollingRaceHooks = {}) {
    const el = document.createElement("div")
    el.style.cssText =
      "position:fixed;left:50%;top:20%;transform:translateX(-50%);z-index:60;" +
      "pointer-events:none;text-align:center;color:#fff;font:700 22px/1.2 system-ui,sans-serif;" +
      "letter-spacing:.06em;text-transform:uppercase;text-shadow:0 2px 12px rgba(0,0,0,.8);display:none"
    document.body.appendChild(el)
    this.el = el
  }

  get active(): boolean {
    return this.phase !== "idle"
  }

  get opponentDir(): 1 | -1 | 0 {
    return this.phase === "idle" ? 0 : (this.opp?.ai.profile.dir ?? 1)
  }

  private show(html: string, big = false) {
    if (html === this.lastText) return
    this.lastText = html
    this.el.style.display = html ? "block" : "none"
    this.el.style.fontSize = big ? "92px" : "22px"
    this.el.innerHTML = html
  }

  private find(
    pb: PlayerBody,
    speedKmh: number,
    traffic: Rival[],
  ): Rival | null {
    if (speedKmh < 60) return null
    const pp = pb.translation()
    const f = fwdOf(pb.rotation())
    let best: Rival | null = null
    let bestD = Infinity
    for (const tc of traffic) {
      if (!tc.visual.group.visible || tc.ai.recovering) continue
      const tp = tc.car.body.translation()
      const tf = fwdOf(tc.car.body.rotation())
      if (f.x * tf.x + f.z * tf.z < 0.94) continue
      const rx = tp.x - pp.x
      const rz = tp.z - pp.z
      const long = rx * f.x + rz * f.z
      const lat = Math.abs(rx * -f.z + rz * f.x)
      if (Math.abs(long) > 12 || lat < 1.4 || lat > 9) continue
      const v = tc.car.forwardSpeed * 3.6
      if (v < 55 || Math.abs(v - speedKmh) > 35) continue
      const d = Math.hypot(long, lat)
      if (d < bestD) {
        bestD = d
        best = tc
      }
    }
    return best
  }

  private end(msg: string) {
    const opp = this.opp
    if (opp && this.saved) {
      opp.ai.profile.cruiseKmh = this.saved.cruise
      opp.ai.profile.aggression = this.saved.aggression
      opp.ai.profile.reaction = this.saved.reaction
    }
    this.phase = "idle"
    this.opp = null
    this.saved = null
    this.resultT = 3
    this.show(msg)
    if (opp) this.hooks.onEnd?.(opp)
  }

  update(
    dt: number,
    inp: RollingRaceInput,
    pb: PlayerBody,
    speedKmh: number,
    traffic: Rival[],
    allowed: boolean,
  ) {
    const pressed = inp.toggleAbsPressed
    if (!allowed) {
      if (this.phase !== "idle") this.end("")
      this.show("")
      return
    }
    if (this.phase === "idle") {
      if (this.resultT > 0) {
        this.resultT -= dt
        if (this.resultT <= 0) this.show("")
      }
      const cand = this.find(pb, speedKmh, traffic)
      if (cand) {
        this.hintCar = cand
        this.hintHold = HINT_HOLD
      } else if (this.hintHold > 0) {
        this.hintHold -= dt
        if (this.hintHold <= 0) this.hintCar = null
      }
      if (this.hintCar && this.hintHold > 0) {
        if (pressed) {
          inp.toggleAbsPressed = false
          this.opp = this.hintCar
          const pr = this.opp.ai.profile
          this.saved = {
            cruise: pr.cruiseKmh,
            aggression: pr.aggression,
            reaction: pr.reaction,
          }
          this.phase = "count"
          this.count = COUNT_S
          this.hintCar = null
          this.hooks.onStart?.(this.opp)
          return
        }
        if (this.resultT <= 0)
          this.show('Rolling Race (<b style="color:#ffd23f">B</b>)')
      } else if (this.resultT <= 0) {
        this.show("")
      }
      return
    }

    const opp = this.opp!
    const pp = pb.translation()
    const op = opp.car.body.translation()
    const f = fwdOf(pb.rotation())
    const rx = op.x - pp.x
    const rz = op.z - pp.z
    const long = rx * f.x + rz * f.z
    if (pressed) {
      inp.toggleAbsPressed = false
      const gap = Math.round(Math.abs(long))
      this.end(
        this.phase === "count"
          ? "Race cancelled!"
          : long > 0
            ? `Opponent ahead by ${gap} m`
            : `You lead by ${gap} m`,
      )
      return
    }
    if (Math.hypot(rx, rz) > MAX_GAP || op.y < -3) {
      this.end("Opponent lost!")
      return
    }
    const pr = opp.ai.profile
    if (this.phase === "count") {
      this.count -= dt
      pr.cruiseKmh = Math.max(speedKmh, 60)
      if (this.count <= 0) {
        this.phase = "race"
        pr.aggression = 1
        pr.reaction = Math.min(pr.reaction, 0.04)
        pr.cruiseKmh = FULL_POTENTIAL_KMH
        this.show('<span style="color:#7dff9a">GO!</span>', true)
        this.resultT = 0
        this.goT = 0.8
      } else {
        this.show(String(Math.ceil(this.count)), true)
      }
      return
    }
    if (this.goT > 0) {
      this.goT -= dt
      if (this.goT <= 0) this.lastText = ""
    }
    if (this.goT <= 0) {
      const gap = Math.round(Math.abs(long))
      this.show(
        long > 0
          ? `<span style="color:#ff6b6b">-${gap} m</span>`
          : `<span style="color:#7dff9a">+${gap} m</span>`,
      )
    }
  }

  private goT = 0

  dispose() {
    if (this.phase !== "idle") this.end("")
    this.el.remove()
  }
}
