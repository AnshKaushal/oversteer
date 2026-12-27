// WebGPU has no variable gl_PointSize, so the old GLSL point-sprite particles
// become one instanced Sprite per system. Per-particle data stays in the same
// BufferAttributes (CPU writes + needsUpdate unchanged); each is read here as
// an instanced attribute.
import * as THREE from "three"
import { NO_MIRROR_LAYER } from "./gpuPost"
import { Sprite, SpriteNodeMaterial } from "three/webgpu"
import {
  cos,
  floor,
  instancedDynamicBufferAttribute,
  mod,
  sin,
  step,
  texture,
  uv,
  vec2,
} from "three/tsl"

// Old size was pixels = aSize * 240 / dist. A world-space quad of size w
// covers ~w * 800 / dist px at 1080p / 68° fov, so w ≈ aSize * 0.3.
const PX_TO_WORLD = 0.3

type N = any

export interface SpriteInputs {
  attr: (name: string) => N
  alpha: N
  pos: N
  /** atlas texel alpha at the rotated sprite coord */
  texA: N
  /** rotated 0..1 sprite coord */
  q: N
}

export function spritePoints(
  geo: THREE.BufferGeometry,
  count: number,
  map: THREE.Texture,
  shade: (i: SpriteInputs) => { color: N; opacity: N },
): THREE.Points {
  // Must be InstancedBufferAttributes: a plain BufferAttribute is read once per
  // sprite corner instead of once per sprite, and nothing lands on screen.
  const attr = (name: string): N => {
    const a = geo.getAttribute(name) as THREE.InstancedBufferAttribute
    if (!a.isInstancedBufferAttribute)
      throw new Error(`spritePoints: "${name}" must be instanced`)
    return instancedDynamicBufferAttribute(a) as N
  }
  const pos = attr("position")
  const rot = attr("aRot")
  const vr = attr("aVar")
  const alpha = attr("aAlpha")

  const m = new SpriteNodeMaterial({ transparent: true, depthWrite: false })
  m.positionNode = pos
  m.scaleNode = attr("aSize").mul(PX_TO_WORLD)

  const p = uv().sub(0.5)
  const c = cos(rot)
  const s = sin(rot)
  const q = vec2(c.mul(p.x).sub(s.mul(p.y)), s.mul(p.x).add(c.mul(p.y))).add(0.5)
  const inside = step(0, q.x).mul(step(q.x, 1)).mul(step(0, q.y)).mul(step(q.y, 1))
  const cell = vec2(mod(vr, 2), floor(vr.div(2)))
  const texA = texture(map, cell.add(q).mul(0.5)).a

  const r = shade({ attr, alpha, pos, texA, q })
  m.colorNode = r.color
  m.opacityNode = r.opacity.mul(inside)

  // No usable motion vectors: tell the temporal upscaler not to trust history.
  m.userData.reactive = 1

  const sp = new Sprite(m)
  sp.count = count
  sp.frustumCulled = false
  sp.layers.set(NO_MIRROR_LAYER)
  return sp as unknown as THREE.Points
}
