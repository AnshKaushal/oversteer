import * as THREE from "three"
import { cameraViewMatrix, lightTargetDirection, smoothstep, vec4 } from "three/tsl"
import { SpotLightNode } from "three/webgpu"

export const HEADLIGHT_CONE = Math.PI / 3.2
export const NPC_HEADLIGHT_CONE = Math.PI / 3.0

// A dipped beam is full to 1 degree above its axis and gone by 6, so it lights
// the road and not the trees and gantries above it.
const FULL_BELOW = Math.sin((1 * Math.PI) / 180)
const NONE_ABOVE = Math.sin((6 * Math.PI) / 180)

type N = any

class HeadlightNode extends (SpotLightNode as N) {
  static get type() {
    return "HeadlightNode"
  }

  getSpotAttenuation(builder: N, angleCosine: N) {
    const aim = lightTargetDirection(this.light) as N
    const up = (cameraViewMatrix as N).mul(vec4(0, 1, 0, 0)).xyz
    const beamUp = up.sub(aim.mul(up.dot(aim))).normalize()
    const toLight = this.getLightVector(builder).normalize()
    const elevation = toLight.dot(beamUp).negate()
    return super
      .getSpotAttenuation(builder, angleCosine)
      .mul(smoothstep(FULL_BELOW, NONE_ABOVE, elevation).oneMinus())
  }
}

export class Headlight extends THREE.SpotLight {}
;(Headlight as N).registerNode(HeadlightNode)
