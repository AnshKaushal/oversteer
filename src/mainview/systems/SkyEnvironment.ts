import * as THREE from "three"
import { float, mix, smoothstep, uniform, vec3 } from "three/tsl"
import { Node } from "three/webgpu"

type N = any

// How far each part of the sky blurs at a given roughness: centre and half
// width of its edge over the direction's height, as polynomials in roughness.
// Fitted to three's prefiltered (GGX) reflections, within 4%.
const TOP = {
  at: [0.299, 0.026, -0.053, 0.068],
  width: [0.282, -0.036, 3.05, -2.047],
}
const GROUND = {
  at: [0.172, 0.008, 0.019, -0.01],
  width: [0.161, -0.154, 4.114, -2.937],
}

const poly = (c: number[], x: N): N =>
  c.reduceRight<N>((sum, k) => (sum === null ? float(k) : sum.mul(x).add(k)), null)

const edge = (fit: typeof TOP, y: N, rough: N): N => {
  const at = poly(fit.at, rough)
  const width = poly(fit.width, rough)
  return smoothstep(at.sub(width), at.add(width), y)
}

/**
 * The sky as a formula: ground, horizon, top and a sun disc.
 *
 * Reflections usually come from a cube map, but WebKit adds about 0.2 s to the
 * compile time of every shader that reads one, and each lit material does.
 */
class SkyLightNode extends (Node as N) {
  readonly top = uniform(new THREE.Color(0))
  readonly horizon = uniform(new THREE.Color(0))
  readonly ground = uniform(new THREE.Color(0))
  readonly sun = uniform(new THREE.Color(0))
  readonly toSun = uniform(new THREE.Vector3(0, 1, 0))

  static get type() {
    return "SkyLightNode"
  }

  constructor() {
    super("vec3")
  }

  setup(builder: N) {
    const { getUV, getTextureLevel } = builder.context
    const dir: N = vec3(getUV(this, builder)).toVar()
    const rough: N = float(getTextureLevel(this)).clamp(0, 1).toVar()
    const sky: N = mix(
      mix(this.horizon as N, this.top as N, edge(TOP, dir.y, rough)),
      this.ground as N,
      edge(GROUND, dir.y.negate(), rough),
    )
    // A disc of 0.1 rad seen through the same blur.
    const r4 = rough.mul(rough).mul(rough).mul(rough)
    const focus: N = float(1).div(r4.mul(2).add(0.005))
    const lobe = focus.mul(dir.dot(this.toSun as N).sub(1)).exp()
    const glow = focus.add(1.7).mul(0.005).mul(lobe)
    return sky.add((this.sun as N).mul(glow))
  }
}

/** Lights the scene from its own sky colours, fog and sun. */
export class SkyEnvironment {
  private readonly node = new SkyLightNode()
  private sun: THREE.DirectionalLight | null = null
  private readonly white = new THREE.Color(0xffffff)

  refresh(scene: THREE.Scene) {
    const bg = scene.background instanceof THREE.Color ? scene.background : null
    const fog = scene.fog?.color ?? bg
    if (!bg || !fog) return
    let s = this.sun
    if (!s || !s.parent) {
      s = null
      scene.traverse((o) => {
        if (!s && (o as THREE.DirectionalLight).isDirectionalLight)
          s = o as THREE.DirectionalLight
      })
      this.sun = s
    }
    const u = this.node as N
    u.top.value.copy(bg)
    u.horizon.value.copy(fog).lerp(this.white, 0.25)
    u.ground.value.copy(fog).multiplyScalar(0.35)
    if (s && s.intensity > 0.05) {
      u.toSun.value.copy(s.position).sub(s.target.position).normalize()
      u.sun.value.copy(s.color).multiplyScalar(Math.max(1, s.intensity) * 6)
    } else u.sun.value.setRGB(0, 0, 0)
    ;(scene as N).environmentNode = this.node
    scene.environmentIntensity = 0.55
  }
}
