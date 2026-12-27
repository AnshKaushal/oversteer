import * as THREE from "three"

export const SHADOW_CELL_M = 8
const SUN_ANGLE_DEG = 0.2

export function coarseTexel(texel: number): number {
  return texel * Math.max(1, Math.round(SHADOW_CELL_M / texel))
}

export function syncShadowOffset(
  dst: THREE.Vector3,
  src: THREE.Vector3,
): boolean {
  if (
    dst.lengthSq() > 0 &&
    dst.angleTo(src) < (SUN_ANGLE_DEG * Math.PI) / 180 &&
    Math.abs(dst.length() - src.length()) < 2
  )
    return false
  dst.copy(src)
  return true
}
