import { lampChannelEmissive } from "../shaderNodes"
import * as THREE from "three"

export interface LampChannels {
  head: { value: number }
  tail: { value: number }
}

export function enableLampChannels(
  mat: THREE.MeshStandardMaterial,
): LampChannels {
  const existing = mat.userData.lampChannels as LampChannels | undefined
  if (existing) return existing
  const ch: LampChannels = { head: { value: 0 }, tail: { value: TAIL_IDLE } }
  mat.userData.lampChannels = ch
  lampChannelEmissive(mat)
  mat.needsUpdate = true
  return ch
}

const HEAD_GAIN = 6
const TAIL_IDLE = 0.3
const TAIL_ON = 0.6
const BRAKE_GAIN = 2

export function setLampChannels(
  ch: LampChannels,
  lit: boolean,
  power: number,
  dim: number,
  brake: number,
) {
  ch.head.value = lit ? HEAD_GAIN * power * dim : 0
  ch.tail.value = Math.max(
    lit ? TAIL_ON * power : TAIL_IDLE,
    BRAKE_GAIN * brake,
  )
}
