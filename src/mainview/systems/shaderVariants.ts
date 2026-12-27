import type * as THREE from "three"
import type { DrawObject } from "./mirrorLook"

type N = any

/** Pipeline settings three's shader key leaves out or only tests for zero. */
const PIPELINE_STATE = [
  "premultipliedAlpha",
  "blendSrc",
  "blendDst",
  "blendEquation",
  "depthFunc",
  "polygonOffsetFactor",
  "polygonOffsetUnits",
]

/** The order of the vertex data is part of a pipeline too. */
const layoutOf = (geometry: N): string[] =>
  Object.entries(geometry.attributes as Record<string, N>).map(
    ([name, a]) =>
      `${name}${a.itemSize}${a.array?.constructor.name}${a.normalized}${a.data?.stride ?? ""}`,
  )

/**
 * Lets a warm-up draw one object per distinct shader instead of every object.
 *
 * three keeps about ten small objects and several weak maps for everything it
 * ever prepared to draw, and WebKit walks all weak maps on every memory
 * clean-up. Preparing whole cars in every look made each clean-up drop frames.
 */
export class ShaderVariants {
  private readonly built = new Set<string>()
  private readonly uploaded = new WeakSet<THREE.Texture>()
  private readonly kept = new WeakSet<object>()
  private keyOf: ((self: N) => string | number) | null = null

  constructor(private readonly renderer: N) {}

  /**
   * Call before a warm-up, then call the result when it has finished.
   * `look` may swap materials on the way in.
   */
  begin(look: ((draw: DrawObject) => DrawObject) | null = null) {
    const r = this.renderer
    const draw: DrawObject = r.renderObject.bind(r)
    const firstOnly = this.firstOnly(draw)
    r.renderObject = look ? look(firstOnly) : firstOnly
    return () => {
      delete r.renderObject
    }
  }

  private firstOnly(draw: DrawObject): DrawObject {
    // Some draws set off a whole other pass: a full-screen quad draws the scene
    // it shows, the first lit object its shadow map. Skipping one of those would
    // silently skip everything behind it, so they are drawn, new shader or not.
    const lit = new Set<number>()
    return (object, scene, camera, geometry, material, ...rest) => {
      const key = this.variant(object, scene, geometry, material)
      if (key !== null) {
        const pass = this.renderer._currentRenderContext.id
        const opensShadows =
          !scene.overrideMaterial &&
          object.receiveShadow &&
          material.isMeshStandardMaterial &&
          !lit.has(pass)
        if (opensShadows) lit.add(pass)
        else if (!object.isQuadMesh && this.built.has(key))
          return this.upload(material)
        this.built.add(key)
      }
      draw(object, scene, camera, geometry, material, ...rest)
    }
  }

  /** Null when three's own key is not available yet: then draw everything. */
  private variant(object: N, scene: N, geometry: N, material: N) {
    const r = this.renderer
    if (!this.keyOf) {
      const [any] = r._objects?._renderObjects ?? []
      if (typeof any?.getMaterialCacheKey !== "function") return null
      const proto = Object.getPrototypeOf(any)
      this.keyOf = (self) => proto.getMaterialCacheKey.call(self)
      this.geometryKey = proto.getGeometryCacheKey
    }
    const context = r._currentRenderContext
    if (!context) return null
    const key = this.keyOf({
      object,
      material,
      geometry,
      scene,
      context,
      renderer: r,
      _nodes: r._nodes,
      clippingContextCacheKey: "",
      getGeometryCacheKey: this.geometryKey,
    })
    const over = scene.overrideMaterial
    return [
      context.id,
      // three's key only says whether a shadow side is set, not which.
      over ? `${over.id},${material.side},${material.shadowSide}` : "",
      object.type,
      !!geometry.index,
      ...layoutOf(geometry),
      ...PIPELINE_STATE.map((k) => material[k]),
      object.matrixWorld.determinant() < 0,
      key,
    ].join("|")
  }
  private geometryKey: N = null

  /** Skipped objects still need their pictures on the GPU before the drive. */
  private upload(material: N) {
    for (const t of Object.values(material) as N[])
      if (t?.isTexture && !t.isRenderTargetTexture && !this.uploaded.has(t)) {
        this.uploaded.add(t)
        this.renderer.initTexture(t)
      }
  }

  /**
   * three drops a shader together with the last object using it. Counts one
   * extra user, so a variant stays built when a car leaves the road.
   */
  keep() {
    const r = this.renderer
    for (const o of r._objects?._renderObjects ?? []) {
      if (this.kept.has(o)) continue
      const { pipeline } = r._pipelines.get(o)
      const { nodeBuilderState } = r._nodes.get(o)
      if (!pipeline || !nodeBuilderState) continue
      this.kept.add(o)
      nodeBuilderState.usedTimes++
      pipeline.usedTimes++
      pipeline.vertexProgram.usedTimes++
      pipeline.fragmentProgram.usedTimes++
    }
  }
}
