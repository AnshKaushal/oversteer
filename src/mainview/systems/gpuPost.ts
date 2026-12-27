// WebGPU post chain:
//   scene (render scale) -> AO -> upscale -> motion blur -> bloom -> tone map
// The graph is rebuilt only when an effect is switched on or off; strengths
// and sharpness are uniforms.
import type { MirrorLook } from "./mirrorLook"
import * as THREE from "three/webgpu"
import {
  convertToTexture,
  float,
  mix,
  mrt,
  output,
  pass,
  renderOutput,
  rtt,
  uniform,
  vec4,
  velocity,
} from "three/tsl"
import { bloom } from "three/addons/tsl/display/BloomNode.js"
import { denoise } from "three/addons/tsl/display/DenoiseNode.js"
import { fxaa } from "three/addons/tsl/display/FXAANode.js"
import { ao } from "three/addons/tsl/display/GTAONode.js"
import { sharpen } from "three/addons/tsl/display/SharpenNode.js"
import { smaa } from "three/addons/tsl/display/SMAANode.js"
import { taau } from "three/addons/tsl/display/TAAUNode.js"
import { streak } from "./motionBlur"
import { revealAll, withNeutralTarget } from "./renderState"
import { ShaderVariants } from "./shaderVariants"
import { upscale, upscaleSpatial, type UpscalerNode } from "@pmndrs/upscaler"

type N = any

export type UpscaleMode = "spatial" | "temporal" | "taau"
export type AAMode = "off" | "fxaa" | "smaa" | "msaa"
export const AA_MODES: { id: AAMode; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "fxaa", label: "FXAA" },
  { id: "smaa", label: "SMAA" },
  { id: "msaa", label: "MSAA" },
]

export interface PostOptions {
  /** used only while the upscaler is off: the upscalers anti-alias themselves */
  aa: AAMode
  /** null = upscaler off, render at native resolution */
  upscale: UpscaleMode | null
  /** 0.25..1, only used when `upscale` is set */
  scale: number
  /** 0..1 each, 0 = off */
  sharpness: number
  bloom: number
  ao: number
  /** Share of the movement since the last frame that is blurred. */
  motionBlur: number
}

export interface CompileContext {
  camera: THREE.Camera
  target: THREE.RenderTarget
  /** Swaps in the mirror's own materials. */
  look: MirrorLook
}

/** Objects on this layer are drawn normally but left out of mirror passes. */
export const NO_MIRROR_LAYER = 1

const BLOOM_THRESHOLD = 1.1
const BLOOM_RADIUS = 0.5
const AO_RADIUS = 0.6

export class GpuPost {
  private pipeline: THREE.RenderPipeline | null = null
  private key = ""
  private compiling: Promise<void> = Promise.resolve()
  private disposed = false
  /** Objects still being compiled. */
  private readonly pending = new Set<THREE.Object3D>()
  private scenePass: ReturnType<typeof pass> | null = null
  private aoNode: N = null
  private aoBlur: N = null
  private litNode: N = null
  private upscaler: UpscalerNode | null = null
  private disposables: { dispose?(): void }[] = []
  // three's RCAS runs backwards: 0 = strongest, 2 = none.
  private readonly rcasStops = uniform(1)
  private readonly variants: ShaderVariants
  private readonly bloomStrength = uniform(0)
  private readonly aoStrength = uniform(0)
  private readonly blurStrength = uniform(0)

  constructor(
    private renderer: THREE.WebGPURenderer,
    private scene: THREE.Scene,
    private camera: THREE.Camera,
  ) {
    camera.layers.enable(NO_MIRROR_LAYER)
    this.variants = new ShaderVariants(renderer)
  }

  private track<T>(node: T): T {
    this.disposables.push(node as { dispose?(): void })
    return node
  }

  /**
   * Post effects can trigger the scene pass while they have their own opaque
   * clear colour set, which would lose a see-through background.
   */
  private keepClearColor(targets: ReturnType<typeof mrt>) {
    const colour = this.renderer.getClearColor(new THREE.Color() as N)
    targets.setClearColor("output", colour as N, this.renderer.getClearAlpha())
    return targets
  }

  private build(o: PostOptions) {
    this.disposeChain()
    const temporal = o.upscale === "temporal" || o.upscale === "taau"
    const msaa = !o.upscale && o.aa === "msaa"
    const sp = pass(this.scene, this.camera, { samples: msaa ? 4 : 0 })
    this.scenePass = sp

    if (temporal || o.motionBlur > 0) {
      // Particles have no usable motion of their own, so they leave the motion
      // of whatever is behind them alone and mark the pixel "reactive".
      const reactive = uniform(0).onObjectUpdate(
        ({ material }: N) => material?.userData?.reactive ?? 0,
      ) as N
      const targets = mrt({
        output,
        velocity: vec4((velocity as N).xy, 0, float(1).sub(reactive)),
        reactive: vec4(1, 1, 1, (output as N).a.mul(reactive)),
      })
      const over = new THREE.BlendMode(THREE.NormalBlending)
      targets.setBlendMode("velocity", over)
      targets.setBlendMode("reactive", over)
      if (!this.scene.background) this.keepClearColor(targets)
      targets.setClearColor("velocity", 0x000000, 0)
      targets.setClearColor("reactive", 0x000000, 0)
      sp.setMRT(targets)
    } else if (!this.scene.background && this.renderer.getClearAlpha() === 0) {
      sp.setMRT(this.keepClearColor(mrt({ output })))
    }

    let img: N = sp.getTextureNode("output")
    const depth: N = sp.getTextureNode("depth")

    if (o.ao > 0) {
      const g: N = this.track(ao(depth, null as N, this.camera))
      g.radius.value = AO_RADIUS
      g.samples.value = 8
      g.useTemporalFiltering = temporal
      this.aoNode = g
      let occlusion: N = g.getTextureNode()
      if (!temporal) {
        // The blur rebuilds surface normals at every tap, which is very slow
        // per screen pixel. Run it at the AO's own half resolution instead.
        const blurred = this.track(
          denoise(occlusion, depth, null as N, this.camera),
        )
        occlusion = this.aoBlur = this.track(rtt(blurred as N))
      }
      const lit = img.rgb.mul(mix(float(1), occlusion.r, this.aoStrength))
      this.litNode = this.track(rtt(vec4(lit, img.a)))
      img = this.litNode
    }

    if (o.upscale === "temporal") {
      this.upscaler = upscale(
        img,
        depth,
        sp.getTextureNode("velocity"),
        this.camera as N,
        { reactive: sp.getTextureNode("reactive") },
      )
      img = this.track(this.upscaler)
    } else if (o.upscale === "taau") {
      img = this.track(
        taau(img, depth, sp.getTextureNode("velocity"), this.camera as N) as N,
      )
    } else if (o.upscale === "spatial") {
      this.upscaler = upscaleSpatial(img)
      img = this.track(this.upscaler)
    }

    if (o.motionBlur > 0) {
      img = streak(
        convertToTexture(img),
        sp.getTextureNode("velocity"),
        this.blurStrength,
      )
    }
    if (o.bloom > 0) {
      const src: N = convertToTexture(img)
      const glow: N = this.track(bloom(src, 1, BLOOM_RADIUS, BLOOM_THRESHOLD))
      img = vec4(src.rgb.add(glow.rgb.mul(this.bloomStrength)), src.a)
    }

    const p = new THREE.RenderPipeline(this.renderer)
    // These filters work on display-range colour, so tone-map before them.
    const display = () => {
      p.outputColorTransform = false
      return renderOutput(img)
    }
    if (o.upscale === "taau")
      img = this.track(sharpen(display() as N, this.rcasStops as N) as N)
    else if (!o.upscale && o.aa === "fxaa") img = fxaa(display() as N)
    else if (!o.upscale && o.aa === "smaa") {
      // SMAA writes opaque alpha; the garage canvas needs the real one.
      const alpha = (sp.getTextureNode("output") as N).a
      img = vec4((this.track(smaa(display() as N) as N) as N).rgb, alpha)
    }

    p.outputNode = img
    this.pipeline = p
  }

  /** False on the WebGL2 fallback three uses where WebGPU is missing. */
  private get webgpu(): boolean {
    return (this.renderer.backend as N).isWebGPUBackend === true
  }

  /** The upscaler package needs compute shaders, which WebGL2 lacks. */
  private supportedOptions(o: PostOptions): PostOptions {
    if (!o.upscale || this.webgpu) return o
    return { ...o, upscale: "taau" }
  }

  private prepare(requested: PostOptions) {
    const o = this.supportedOptions(requested)
    const key = [
      o.upscale ?? o.aa,
      o.ao > 0,
      o.bloom > 0,
      o.motionBlur > 0,
    ].join("|")
    if (key !== this.key || !this.pipeline) {
      this.build(o)
      this.key = key
    }
    const sharp = clamp01(o.sharpness)
    this.rcasStops.value = 2 * (1 - sharp)
    // The inner Upscaler only exists after the node's first setup.
    const up = this.upscaler?.upscaler
    if (up) up.settings.sharpness = sharp
    this.bloomStrength.value = o.bloom * 0.9
    this.aoStrength.value = clamp01(o.ao * 1.5)
    this.blurStrength.value = o.motionBlur

    const scale = o.upscale ? Math.max(0.25, Math.min(1, o.scale)) : 1
    this.scenePass!.setResolutionScale(scale)
    if (this.aoNode) this.aoNode.resolutionScale = scale * 0.5
    this.aoBlur?.setResolutionScale(scale * 0.5)
    this.litNode?.setResolutionScale(scale)
  }

  /**
   * three compiles in slices with frames in between. Drawing an object halfway
   * builds its shader a second time, and it can end up with the bindings of
   * one build and the code of the other. So it stays hidden until it is ready.
   */
  render(o: PostOptions) {
    const hidden = [...this.pending].filter((p) => p.visible)
    for (const p of hidden) p.visible = false
    try {
      withNeutralTarget(this.renderer, () => {
        this.prepare(o)
        this.pipeline!.render()
      })
    } finally {
      for (const p of hidden) p.visible = true
    }
  }

  /**
   * Draws right away to build shaders. three redraws the scene and its shadows
   * only once per frame number, so without a new one a second draw in the same
   * tick is silently skipped.
   */
  warmRender(o: PostOptions) {
    ;(this.renderer as N)._nodes.nodeFrame.update()
    const end = this.variants.begin()
    try {
      this.render(o)
    } finally {
      end()
    }
    this.variants.keep()
  }

  /**
   * Builds an object's pipelines ahead of time, for the exact outputs the
   * scene pass (and optionally a mirror pass) draws with. Compiling for any
   * other target is wasted work: the real one still stalls on first sight.
   *
   * One at a time: the renderer has a single current target, and three reads
   * it for every queued item, not just when the compile starts.
   */
  compileAsync(
    obj: THREE.Object3D,
    o: PostOptions,
    mirror: CompileContext | null = null,
    fades = false,
    onProgress: ((done: number) => void) | null = null,
  ): Promise<void> {
    if (obj !== this.scene) this.pending.add(obj)
    const job = this.compiling.then(async () => {
      if (this.disposed) return
      withNeutralTarget(this.renderer, () => this.prepare(o))
      const sp = this.scenePass as N
      const size = this.renderer.getDrawingBufferSize(new THREE.Vector2())
      sp.renderTarget.samples = sp.options.samples ?? 0
      sp.setSize(size.x, size.y)
      const both = async () => {
        await this.compileFor(
          obj,
          sp.renderTarget,
          sp.getMRT(),
          this.camera,
          null,
          onProgress,
        )
        if (mirror && !this.disposed)
          await this.compileFor(obj, mirror.target, null, mirror.camera, mirror.look)
      }
      await both()
      if (fades) {
        // Fading flips `transparent`, which is a different pipeline.
        const restore = flipTransparent(obj)
        try {
          await both()
        } finally {
          restore()
        }
      }
    })
    const ready = job.finally(() => this.pending.delete(obj))
    this.compiling = ready.catch(() => {})
    return ready
  }

  /** Everything a mirror needs, so switching it on does not stall a frame. */
  compileMirror(
    o: PostOptions,
    mirror: CompileContext,
    probe: THREE.Object3D | null,
  ): Promise<void> {
    const job = this.compiling.then(async () => {
      if (this.disposed) return
      await this.compileFor(this.scene, mirror.target, null, mirror.camera, mirror.look)
    })
    this.compiling = job.catch(() => {})
    return probe ? job.then(() => this.compileAsync(probe, o)) : job
  }

  private async compileFor(
    obj: THREE.Object3D,
    target: THREE.RenderTarget,
    mrtNode: N,
    camera: THREE.Camera,
    look: MirrorLook | null = null,
    onProgress: ((done: number) => void) | null = null,
  ) {
    // three's WebGL2 precompile is unreliable; there, compile on first draw.
    if (!this.webgpu) return
    const r = this.renderer as N
    r.setRenderTarget(target)
    r.setMRT(mrtNode)
    try {
      // The list of objects is taken before compileAsync first yields.
      const restore = revealAll(obj)
      // compileAsync ignores setRenderObjectFunction, so this swaps the method.
      const end = this.variants.begin(look && ((draw) => look.wrap(draw)))
      const done = r.compileAsync(
        obj,
        camera,
        this.scene,
        onProgress && ((e: ProgressEvent) => onProgress(e.loaded / e.total)),
      )
      end()
      restore()
      await done
      this.variants.keep()
    } finally {
      r.setRenderTarget(null)
      r.setMRT(null)
    }
  }

  private disposeChain() {
    for (const d of this.disposables) d.dispose?.()
    this.disposables = []
    this.upscaler = null
    this.aoNode = null
    this.aoBlur = null
    this.litNode = null
    this.scenePass?.dispose()
    this.pipeline?.dispose()
    this.pipeline = null
    this.scenePass = null
  }

  dispose() {
    this.disposed = true
    this.disposeChain()
  }
}

function flipTransparent(root: THREE.Object3D): () => void {
  const mats = new Set<THREE.Material>()
  root.traverse((c) => {
    const m = (c as THREE.Mesh).material
    for (const x of Array.isArray(m) ? m : m ? [m] : []) mats.add(x)
  })
  for (const m of mats) m.transparent = !m.transparent
  return () => {
    for (const m of mats) m.transparent = !m.transparent
  }
}

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v))
}
