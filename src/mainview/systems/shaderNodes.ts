// Node (TSL) versions of the shader tweaks that used to live in
// `onBeforeCompile`, which WebGPURenderer never calls. The renderer copies
// node properties from classic materials, so they can be set directly.
import * as THREE from "three"
import {
  bool,
  float,
  materialReference,
  mod,
  output,
  positionView,
  positionWorld,
  rangeFogFactor,
  screenCoordinate,
  smoothstep,
  uniform,
  uv,
  vec4,
} from "three/tsl"

type N = any

/** Ordered-dither dissolve between two view distances. Shadows stay whole. */
export function dissolveByDistance(m: THREE.Material, from: number, to: number) {
  const keep = float(1).sub(smoothstep(from, to, positionView.length()))
  const p = mod(screenCoordinate.xy, 4).floor() as N
  const bayer = mod(
    p.x.mul(4).add(p.y.mul(7)).add(mod(p.y, 2).mul(p.x).mul(3)),
    16,
  )
    .div(16)
    .add(0.03)
  const n = m as N
  n.maskNode = keep.greaterThanEqual(bayer)
  // The shadow pass sees the light's camera, where view distance is meaningless.
  n.maskShadowNode = bool(true)
}

const fogNear = uniform(1e8).onRenderUpdate(
  ({ scene }: N) => scene?.fog?.near ?? 1e8,
) as N
const fogFar = uniform(1e9).onRenderUpdate(
  ({ scene }: N) => scene?.fog?.far ?? 1e9,
) as N

/** Additive glows must fade to black in fog, not towards the fog colour. */
export function fadeWithFog<T extends THREE.Material & { fog: boolean }>(m: T): T {
  m.fog = false
  const n = m as N
  n.outputNode = vec4(
    output.rgb.mul(float(1).sub(rangeFogFactor(fogNear, fogFar) as N)),
    output.a,
  )
  return m
}

/** Fade a material's own emissive out with distance. */
export function fadeEmissive(m: THREE.MeshStandardMaterial, from: number, to: number) {
  const n = m as N
  n.emissiveNode = (materialReference("emissive", "color") as N)
    .mul(materialReference("emissiveIntensity", "float"))
    .mul(float(1).sub(smoothstep(from, to, positionView.length())))
}

const REVERSE_U = 0.135

/**
 * One emissive map drives head and tail lamps separately: white texels are
 * headlights, red ones tail lights. Gains are read per material (by path), so
 * every car can share one shader without sharing brake lights.
 */
export function lampChannelEmissive(m: THREE.MeshStandardMaterial) {
  const texel = (materialReference("emissiveMap", "texture") as N).rgb
  const low = texel.r.min(texel.g).min(texel.b)
  const white = smoothstep(0.35, 0.65, low)
  const red = smoothstep(0.35, 0.65, texel.r).mul(
    float(1).sub(smoothstep(0.2, 0.5, texel.g.max(texel.b))),
  )
  const channel = m.emissiveMap?.channel ?? 0
  const notReverse = (uv(channel) as N).x.step(REVERSE_U)
  const gain = (materialReference("userData.lampChannels.head.value", "float") as N)
    .mul(white)
    .mul(notReverse.oneMinus())
    .add(
      (materialReference("userData.lampChannels.tail.value", "float") as N).mul(red),
    )
  const n = m as N
  n.emissiveNode = (materialReference("emissive", "color") as N)
    .mul(materialReference("emissiveIntensity", "float"))
    .mul(texel)
    .mul(gain)
  m.customProgramCacheKey = () => `lampChannels${channel}`
}

const shadowCentre = uniform(new THREE.Vector3()) as N
const shadowRange = uniform(1e8) as N

/** Drop a material's shadow further than `range` from `centre` (kept live). */
export function limitShadowRange(
  m: THREE.Material,
  centre: THREE.Vector3,
  range: number,
) {
  shadowCentre.value = centre
  shadowRange.value = range
  ;(m as N).maskShadowNode = (positionWorld as N)
    .distance(shadowCentre)
    .lessThan(shadowRange)
}
