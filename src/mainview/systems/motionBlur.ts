import * as THREE from "three"
import {
  Fn,
  If,
  Loop,
  float,
  int,
  interleavedGradientNoise,
  length,
  max,
  min,
  screenCoordinate,
  smoothstep,
  textureSize,
  uv,
  vec2,
  vec4,
  velocity,
} from "three/tsl"

type N = any

const SAMPLES = 16
/** Longest streak, as a share of the screen width. */
const MAX_STREAK = 0.03

/** three's motion is in clip units with y up; textures run 0..1 with y down. */
export const CLIP_TO_UV = [0.5, -0.5] as const

/**
 * Streaks every pixel along its own movement on screen.
 *
 * Replaces three's `motionBlur`, which adds clip-space motion to texture
 * coordinates as it is (so vertical motion is mirrored and everything is twice
 * as long), shows its few samples as separate copies, and smears things that
 * stand still on screen, like the player's car, into the road behind them.
 */
export function streak(color: N, motion: N, strength: N): N {
  return (Fn as N)(() => {
    const size = vec2(textureSize(color, int(0)) as N) as N
    const longest = size.x.mul(MAX_STREAK)
    // Movement during the exposure, in pixels.
    const travel = (at: N): N => {
      const v = motion.sample(at).level(0).xy.mul(vec2(...CLIP_TO_UV))
      const px = v.mul(strength).mul(size).toVar()
      return px.mul(min(float(1), longest.div(max(length(px), 1e-4))))
    }
    const here = uv() as N
    const own = travel(here).toVar()
    const reach = length(own).toVar() as N
    const sum = vec4(color.sample(here).level(0)).toVar() as N
    const weight = float(1).toVar() as N
    ;(If as N)(reach.greaterThan(1), () => {
      // A different offset per pixel turns the separate copies into fine grain.
      const jitter = (interleavedGradientNoise as N)(screenCoordinate.xy)
      Loop({ start: int(0), end: int(SAMPLES), type: "int" }, ({ i }: N) => {
        const t = float(i).add(jitter).div(SAMPLES).sub(0.5) as N
        const at = here.add(own.mul(t).div(size)).toVar()
        // Only blend things that move together: not the car into the road
        // rushing by, nor a tyre into the road it rolls on.
        const theirs = travel(at).toVar() as N
        const apart = length(theirs.sub(own)).div(max(reach, length(theirs)))
        const covers = smoothstep(0.35, 0.8, apart).oneMinus() as N
        sum.addAssign(vec4(color.sample(at).level(0)).mul(covers))
        weight.addAssign(covers)
      })
    })
    return sum.div(weight)
  })()
}

/**
 * Endless surfaces follow the player in steps that cannot be seen, but three
 * would report each step as real movement and smear the surface for a frame.
 */
export function markStandsStill(object: { userData: Record<string, unknown> }) {
  object.userData.standsStill = true
}

/**
 * Largest turn between two frames that a wheel is blurred by. Motion vectors
 * are straight lines, which follow the rim closely only for short turns. At
 * speed a wheel turns half a circle per frame, and a line that long cuts right
 * across it.
 */
const MAX_TURN = 0.45

interface Spin {
  pivot: THREE.Object3D
  /** The pivot's angle when this mesh was last drawn. */
  drawn: number
}
const spins = new WeakMap<object, Spin>()

/** `pivot` turns around its own x axis; its meshes get a short round blur. */
export function markSpins(pivot: THREE.Object3D) {
  pivot.traverse((o) => {
    if ((o as THREE.Mesh).isMesh)
      spins.set(o, { pivot, drawn: pivot.rotation.x })
  })
}

const _local = new THREE.Matrix4()
const _back = new THREE.Matrix4()
const _turn = new THREE.Matrix4()

/** Moves last frame's wheel forward until it is at most MAX_TURN behind. */
function shortenTurn(object: THREE.Object3D, spin: Spin, last: THREE.Matrix4) {
  const turn = spin.pivot.rotation.x - spin.drawn
  const skip = turn - Math.max(-MAX_TURN, Math.min(MAX_TURN, turn))
  if (skip === 0) return
  _local.copy(spin.pivot.matrixWorld).invert().multiply(object.matrixWorld)
  _back.copy(_local).invert()
  last.multiply(_back).multiply(_turn.makeRotationX(skip)).multiply(_local)
}

const node = velocity as N
const { update, updateAfter } = node
node.update = function (this: N, frame: N) {
  update.call(this, frame)
  const { object } = frame
  const last = this.previousModelWorldMatrix.value as THREE.Matrix4
  if (object.userData.standsStill) last.copy(object.matrixWorld)
  const spin = spins.get(object)
  if (spin) shortenTurn(object, spin, last)
}
node.updateAfter = function (this: N, frame: N) {
  updateAfter.call(this, frame)
  const spin = spins.get(frame.object)
  if (spin) spin.drawn = spin.pivot.rotation.x
}
