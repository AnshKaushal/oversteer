import type * as THREE from "three"
import {
  cameraViewMatrix,
  mix,
  normalWorld,
  normalize,
  renderGroup,
  uniform,
  vec4,
} from "three/tsl"
import { Color, LightsNode, Node, Vector3 } from "three/webgpu"

type N = any
const shared = (v: unknown): N => (uniform(v as any) as N).setGroup(renderGroup)

class SunAndSkyNode extends (Node as N) {
  readonly toSun = shared(new Vector3(0, 1, 0))
  readonly sun = shared(new Color(0))
  readonly above = shared(new Color(0))
  readonly below = shared(new Color(0))

  static get type() {
    return "SunAndSkyNode"
  }

  setup(builder: N) {
    const { irradiance, lightingModel, reflectedLight } = builder.context
    irradiance.addAssign(
      mix(this.below, this.above, (normalWorld as N).y.mul(0.5).add(0.5)),
    )
    lightingModel.direct(
      {
        lightDirection: normalize(
          (cameraViewMatrix as N).mul(vec4(this.toSun, 0)).xyz,
        ),
        lightColor: this.sun,
        lightNode: { light: {}, shadowNode: null },
        reflectedLight,
      },
      builder,
    )
  }
}

/**
 * The scene's sun and sky with no shadows and no reflections, so a material
 * lit by it needs no textures of its own. WebKit's compile time depends far
 * more on whether a shader uses textures than on how long it is.
 */
export class PlainLightsNode extends (LightsNode as N) {
  private readonly light = new SunAndSkyNode()

  static get type() {
    return "PlainLightsNode"
  }

  /** Copies the current sun, sky and environment light. */
  follow(lights: THREE.Light[], scene: THREE.Scene) {
    const { toSun, sun, above, below } = this.light
    const add = (into: N, c: THREE.Color, k: number) => {
      into.value.r += c.r * k
      into.value.g += c.g * k
      into.value.b += c.b * k
    }
    for (const u of [sun, above, below]) u.value.setRGB(0, 0, 0)
    for (const l of lights as N[]) {
      if (l.isDirectionalLight) {
        add(sun, l.color, l.intensity)
        toSun.value.copy(l.position).sub(l.target.position).normalize()
      } else if (l.isHemisphereLight) {
        add(above, l.color, l.intensity)
        add(below, l.groundColor, l.intensity)
      }
    }
    const sky = scene.background as THREE.Color | null
    if ((scene as N).environmentNode && sky?.isColor) {
      const k = Math.PI * scene.environmentIntensity
      const horizon = scene.fog?.color ?? sky
      add(above, sky, k)
      add(below, horizon, k * 0.35)
    }
  }

  setupLightsNode() {
    return [this.light]
  }

  get hasLights() {
    return true
  }
}
