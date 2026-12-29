// WebKit's shader compile time hardly depends on length. It charges each
// distinct fragment shader a fixed fee per KIND of texture it reads (2D 0.2 s,
// cube 0.2 s, shadow 0.1 s), and nothing for reusing the same source. So the
// lit materials avoid textures they do not need, and avoid needless variants.
import * as THREE from "three"
import {
  diffuseColor,
  max,
  normalView,
  positionViewDirection,
  roughness,
  uniform,
  vec2,
} from "three/tsl"
import {
  MeshLambertNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  type WebGPURenderer,
} from "three/webgpu"

type N = any

const solid = uniform(0).onObjectUpdate(({ material: m }: N) =>
  !m.transparent && m.blending === THREE.NormalBlending && !m.alphaToCoverage
    ? 1
    : 0,
) as N

// To draw back sides three reverses the winding, so the GPU calls them front
// faces and their normals would point inwards.
const facing = uniform(1).onObjectUpdate(({ material: m }: N) =>
  m.side === THREE.BackSide ? -1 : 1,
) as N

// three's reflection table (DFGLUT) as a formula, average error 0.005. One
// block per term in the view angle (1, n, e^-4n, e^-12n), each a polynomial in
// roughness with [scale, bias] pairs. The well-known mobile approximation is
// 20 times further off and dulls rough ground seen at a shallow angle.
export const REFLECTANCE = [
  [
    [1.1289, -0.2351],
    [2.8112, -0.7308],
    [-13.9917, 5.754],
    [17.927, -8.9876],
    [-7.3566, 4.2237],
  ],
  [
    [-0.1104, 0.2339],
    [-3.2543, 0.6888],
    [17.1157, -5.6867],
    [-25.001, 8.9962],
    [11.0364, -4.2577],
  ],
  [
    [-0.8456, 1.0658],
    [-6.9887, 3.5955],
    [31.5795, -23.7886],
    [-37.4958, 34.6962],
    [14.0325, -15.6199],
  ],
  [
    [-0.3862, 0.3224],
    [5.1586, -6.1783],
    [-10.186, 20.6865],
    [4.3454, -25.0033],
    [1.273, 10.22],
  ],
]

function reflectance(): N {
  const n: N = (normalView as N).dot(positionViewDirection).clamp().toVar()
  const terms: N[] = [null, n, n.mul(-4).exp(), n.mul(-12).exp()]
  let sum: N = null
  REFLECTANCE.forEach((block, i) => {
    let p: N = null
    for (const [scale, bias] of [...block].reverse())
      p = p ? p.mul(roughness).add(vec2(scale, bias)) : vec2(scale, bias)
    const term = terms[i] ? p.mul(terms[i]) : p
    sum = sum ? sum.add(term) : term
  })
  return sum.clamp(0, 1)
}

function lean(Base: N): N {
  return class extends Base {
    // One source for front, back and both sides: three draws see-through
    // two-sided parts back first, then front, each with its own shader.
    setup(builder: N) {
      const m = builder.material
      this.oneSource = !(m.flatShading || m.normalMap || m.bumpMap)
      if (this.oneSource)
        builder.material = Object.create(m, {
          side: { value: THREE.DoubleSide },
        })
      super.setup(builder)
    }

    setupNormal(builder: N) {
      const normal = super.setupNormal(builder)
      return this.oneSource ? normal.mul(facing) : normal
    }

    setupClearcoatNormal(builder: N) {
      const normal = super.setupClearcoatNormal(builder)
      return this.oneSource ? normal.mul(facing) : normal
    }

    // three writes "alpha = 1" into the source of solid materials only, so a
    // material that fades needs two shaders. A uniform makes it one.
    setupDiffuseColor(builder: N) {
      builder.isOpaque = () => false
      try {
        super.setupDiffuseColor(builder)
      } finally {
        delete builder.isOpaque
      }
      ;(diffuseColor as N).a.assign(max((diffuseColor as N).a, solid))
    }

    setupLightingModel(builder: N) {
      const model = super.setupLightingModel(builder)
      if (!("dfg" in model)) return model
      let table: N = null
      Object.defineProperty(model, "dfg", {
        get: () => table,
        set: (v) => {
          // Already queued for output by now, so change what it computes.
          if (v) v.node = reflectance()
          table = v
        },
      })
      return model
    }
  }
}

const LeanStandard = lean(MeshStandardNodeMaterial)
const LeanPhysical = lean(MeshPhysicalNodeMaterial)
const LeanLambert = lean(MeshLambertNodeMaterial)

const blank = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
blank.colorSpace = THREE.SRGBColorSpace
blank.minFilter = THREE.LinearFilter
blank.magFilter = THREE.LinearFilter
blank.needsUpdate = true

export const isBlank = (t: THREE.Texture | null) => t === blank

/**
 * Gives textured materials both a colour and a glow map, white where one is
 * missing, so they share a shader. Materials with no texture stay without.
 */
export function evenMaps(root: THREE.Object3D, extra: THREE.Material[] = []) {
  const fill = (m: THREE.MeshStandardMaterial) => {
    if (!m.isMeshStandardMaterial || !m.map === !m.emissiveMap) return
    m.map ??= blank
    m.emissiveMap ??= blank
    m.needsUpdate = true
  }
  root.traverse((o) => {
    const { material: m } = o as THREE.Mesh
    for (const x of Array.isArray(m) ? m : m ? [m] : [])
      fill(x as THREE.MeshStandardMaterial)
  })
  for (const m of extra) fill(m as THREE.MeshStandardMaterial)
}

/** Call before the renderer draws anything. */
export function useLeanMaterials(renderer: WebGPURenderer) {
  const { materialNodes } = (renderer as N).library
  materialNodes.set("MeshStandardMaterial", LeanStandard)
  materialNodes.set("MeshPhysicalMaterial", LeanPhysical)
  materialNodes.set("MeshLambertMaterial", LeanLambert)
}
