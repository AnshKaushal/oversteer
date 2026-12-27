// GPU side of the CRT effect:
//   content (phosphor cells, ping-pong) -> glow (1/4 res, blurred) -> display
// Pixel coordinates in the shaders run bottom-up, textures top-down; `up()`
// and the row lookups convert between the two.
import * as THREE from "three/webgpu"
import * as TSL from "three/tsl"

// TSL's chained types do not survive the helper functions below.
type N = any
const {
  Fn,
  If,
  Loop,
  abs,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  fwidth,
  int,
  ivec2,
  length,
  max,
  min,
  mix,
  mod,
  pow,
  screenCoordinate,
  sin,
  smoothstep,
  sqrt,
  step,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} = TSL as N

const TAU = Math.PI * 2
const v2 = () => new THREE.Vector2()

function makeUniforms() {
  const f = (v = 0): N => uniform(v)
  return {
    grid: uniform(v2()) as N,
    // content
    time: f(),
    amplitude: f(),
    frequency: f(),
    levels: f(2),
    decay: f(),
    reveal: f(1),
    rise: f(1),
    seed: uniform(new THREE.Vector4()) as N,
    // glow
    glowSize: uniform(v2()) as N,
    sigma: f(1),
    // display
    resolution: uniform(v2()) as N,
    pixel: f(1),
    clock: f(),
    color: uniform(new THREE.Vector3()) as N,
    background: uniform(new THREE.Vector3()) as N,
    opaque: f(),
    light: f(),
    lines: f(200),
    scanline: f(),
    curve: f(),
    corners: f(),
    maskType: f(),
    mask: f(),
    bloom: f(),
    brightness: f(1),
    noise: f(),
    flicker: f(),
    interference: f(),
    vignette: f(),
    shift: f(),
    warm: f(1),
    focus: f(1),
    static: f(),
    roll: f(),
    tear: f(),
    gain: f(1),
    magnet: uniform(new THREE.Vector4()) as N,
    purity: f(),
  }
}
export type CrtUniforms = ReturnType<typeof makeUniforms>

const up = (size: N): N =>
  vec2(screenCoordinate.x, size.y.sub(screenCoordinate.y))

const hash = Fn(([p0]: N[]) => {
  const p = fract(p0.mul(vec2(123.34, 456.21))).toVar()
  p.addAssign(dot(p, p.add(45.32)))
  return fract(p.x.mul(p.y))
}) as N

function contentNode(u: CrtUniforms, previous: N): N {
  return Fn(() => {
    const cell = floor(up(u.grid))
    const t = u.time
    const uv = cell.add(0.5).div(u.grid).sub(0.5).mul(u.frequency).add(0.5).toVar()
    const cx = uv.x.add(sin(t.div(2).add(u.seed.w)).mul(0.5))
    const cy = uv.y.add(cos(t.div(4).add(u.seed.x.mul(0.7))).mul(0.5))
    const x2 = cx.mul(cx).toVar()
    const y2 = cy.mul(cy).toVar()
    const ring = (a: number, b: number): N =>
      sin(sqrt(x2.mul(a).add(y2.mul(b)).add(1)).add(t))
    const swirl = uv.y
      .mul(sin(t.div(2).add(u.seed.z)))
      .add(uv.x.mul(cos(t.div(5))))
    const field = sin(uv.x.mul(0.5).add(t.div(5)).add(u.seed.x))
      .mul(0.7)
      .add(sin(uv.y.mul(1.6).add(t.div(5)).add(u.seed.y)).mul(3))
      .add(sin(swirl.mul(10).add(t.div(2))))
      .add(ring(100, 100).mul(0.4))
      .add(ring(75, 25).mul(0.9))
      .sub(ring(256, 25).mul(1.4))
      .add(sin(uv.y.mul(0.5).add(uv.x).add(sin(t))).mul(0.3))
    const s = sin(field.mul(u.amplitude))
      .mul(0.499)
      .add(0.5)
      .mul(mix(float(1).div(u.levels), 1, u.reveal))
    const level = floor(s.mul(u.levels)).div(max(u.levels.sub(1), 1))
    const prev = previous.load(ivec2(screenCoordinate.xy)).r.toVar()
    const lifted = min(level, prev.add(u.rise))
    return vec4(max(lifted, prev.mul(u.decay).sub(0.004)), level, 0, 1)
  })()
}

function glowNode(u: CrtUniforms, content: N): N {
  const v = content.sample(screenCoordinate.xy.div(u.glowSize)).r
  return vec4(v.mul(v), 0, 0, 1)
}

function blurNode(u: CrtUniforms, source: N, dir: N): N {
  return Fn(() => {
    const uv = screenCoordinate.xy.div(u.glowSize)
    const stride = max(u.sigma.mul(0.55), 0.5)
    const total = float(0).toVar()
    const sum = float(0).toVar()
    Loop({ start: int(-7), end: int(7), type: "int", condition: "<=" }, ({ i }: N) => {
      const x = float(i).mul(stride).toVar()
      const w = exp(x.mul(x).mul(-0.5).div(u.sigma.mul(u.sigma))).toVar()
      // Level 0 explicitly: implicit derivatives are not allowed in loops.
      sum.addAssign(source.sample(uv.add(dir.mul(x).div(u.glowSize))).level(0).r.mul(w))
      total.addAssign(w)
    })
    return vec4(sum.div(total), 0, 0, 1)
  })()
}

function displayNode(u: CrtUniforms, content: N, glowMap: N): N {
  const curve = Fn(([uv]: N[]) => {
    const out = uv.toVar()
    If(u.curve.greaterThan(0), () => {
      const c2 = u.curve.mul(u.curve)
      const corner = u.curve.div(sqrt(max(c2.sub(2), 0.001)))
      const p = uv.sub(0.5).mul(2).toVar()
      p.assign(p.mul(u.curve).div(sqrt(max(c2.sub(dot(p, p)), 0.001))).div(corner))
      out.assign(p.mul(0.5).add(0.5))
    })
    return out
  }) as N

  const lineValue = Fn(([x, y]: N[]) => {
    const inside = step(0, x).mul(step(x, 1)).mul(step(0, y)).mul(step(y, 1))
    const cx = x.mul(u.grid.x).sub(0.5).toVar()
    const c0 = floor(cx).toVar()
    const row = u.grid.y.sub(1).sub(floor(y.mul(u.grid.y)).clamp(0, u.grid.y.sub(1)))
    const at = (c: N): N =>
      content.load(ivec2(int(c.clamp(0, u.grid.x.sub(1))), int(row))).r
    const soft = mix(0.5, 0.14, u.focus)
    const k = smoothstep(float(0.5).sub(soft), soft.add(0.5), cx.sub(c0))
    return pow(max(mix(at(c0), at(c0.add(1)), k), 0), 1.25).mul(inside)
  }) as N

  const beam = Fn(([uv]: N[]) => {
    const ly = uv.y.mul(u.lines).sub(0.5).toVar()
    const r0 = floor(ly).toVar()
    const f = ly.sub(r0).toVar()
    const a = lineValue(uv.x, r0.add(0.5).div(u.lines)).toVar()
    const b = lineValue(uv.x, r0.add(1.5).div(u.lines)).toVar()
    const lobe = (v: N, d: N): N => {
      const s = mix(0.16, 0.34, sqrt(v))
      return v.mul(exp(d.mul(d).mul(-0.5).div(s.mul(s))))
    }
    const lit = lobe(a, f).add(lobe(b, float(1).sub(f)))
    const nearest = f.lessThan(0.5).select(a, b)
    return mix(nearest, lit.mul(1.18), u.scanline.mul(mix(0.3, 1, u.focus)))
  }) as N

  const maskAt = Fn(([px]: N[]) => {
    const m = vec3(1).toVar()
    If(u.maskType.greaterThan(0.5).and(u.mask.greaterThan(0)), () => {
      const shadow = u.maskType.sub(2).abs().lessThan(0.5)
      const slotted = u.maskType.greaterThan(2.5)
      const q = floor(px.div(max(1, floor(u.pixel.add(0.5))))).toVar()
      const low = float(1).sub(u.mask).toVar()
      const column = q.x.add(
        shadow.select(mod(floor(q.y.div(2)), 2).mul(1.5), float(0)),
      )
      const stripe = mod(floor(column), 3).toVar()
      m.assign(
        vec3(
          stripe.lessThan(0.5).select(float(1), low),
          stripe.sub(1).abs().lessThan(0.5).select(float(1), low),
          stripe.greaterThan(1.5).select(float(1), low),
        ),
      )
      If(shadow.and(mod(q.y, 2).greaterThan(0.5)), () => {
        m.mulAssign(mix(1, 0.72, u.mask))
      })
      const slot = mod(q.y.add(mod(floor(q.x.div(3)), 2).mul(2)), 4)
      If(slotted.and(slot.lessThan(1)), () => {
        m.mulAssign(mix(1, 0.45, u.mask))
      })
      m.divAssign(sqrt(low.mul(2).add(1).div(3)))
    })
    return m
  }) as N

  const phosphor = (cov: N): N => {
    const peak = max(max(u.color.r, u.color.g), max(u.color.b, 0.001))
    const weight = vec3(1).sub(u.color.div(peak))
    return u.color.mul(cov).mul(pow(max(cov, vec3(0.0001)), weight.mul(0.7)))
  }

  return Fn(() => {
    const px = up(u.resolution).toVar()
    const frag = px.div(u.resolution).toVar()
    const aspect = u.resolution.x.div(u.resolution.y)
    const uv = curve(frag).toVar()

    // Rounded screen corners. Derivatives must stay outside the branch.
    const margin = u.corners.mul(0.035)
    const radius = u.corners.mul(0.1)
    const q = abs(uv.sub(0.5).mul(vec2(aspect, 1)))
      .sub(float(0.5).sub(margin).mul(vec2(aspect, 1)))
      .add(radius)
      .toVar()
    const sd = length(max(q, vec2(0))).add(min(max(q.x, q.y), 0)).sub(radius).toVar()
    const aa = max(fwidth(sd), 0.0005).toVar()
    const shape = float(1).toVar()
    If(u.corners.greaterThan(0), () => {
      shape.assign(
        float(1)
          .sub(smoothstep(aa.negate(), aa, sd))
          .mul(mix(1, smoothstep(0, 0.06, sd.negate()), 0.35)),
      )
      uv.assign(uv.sub(0.5).div(float(1).sub(margin.mul(2))).add(0.5))
    })

    const rolling = step(0.0001, abs(u.roll))
    uv.y.addAssign(u.roll)
    const wrapped = fract(uv.y).toVar()
    uv.y.assign(mix(uv.y, wrapped, rolling))
    const offset = fract(u.roll)
    const reach = smoothstep(0, 0.08, min(offset, float(1).sub(offset)))
    const blank = mix(
      1,
      smoothstep(0, 0.05, wrapped).mul(smoothstep(0, 0.05, float(1).sub(wrapped))),
      rolling.mul(reach),
    )

    const line = floor(uv.y.mul(u.lines)).toVar()
    const tick = floor(u.clock.mul(30))
    uv.x.addAssign(
      u.tear.mul(0.05).mul(
        sin(uv.y.mul(21).add(u.clock.mul(37)))
          .mul(0.6)
          .add(hash(vec2(line, tick)))
          .sub(0.5),
      ),
    )
    uv.x.addAssign(
      u.interference
        .mul(0.003)
        .mul(hash(vec2(line.mul(0.37), floor(u.clock.mul(24)))).sub(0.5)),
    )

    const dp = frag.sub(u.magnet.xy).mul(vec2(aspect, 1)).toVar()
    const reach2 = max(u.magnet.w.mul(u.magnet.w), 0.0001)
    const fall = exp(dot(dp, dp).negate().div(reach2)).toVar()
    const swirl = vec2(dp.y.negate(), dp.x)
      .div(vec2(aspect, 1))
      .mul(fall)
      .mul(u.magnet.z)
      .mul(0.5)
      .toVar()
    const spread = mix(vec3(0.85), vec3(1, 0.6, 0.2), u.purity)
    const level = vec3(
      beam(uv.add(swirl.mul(spread.r)).add(vec2(u.shift, 0))),
      beam(uv.add(swirl.mul(spread.g))),
      beam(uv.add(swirl.mul(spread.b)).sub(vec2(u.shift, 0))),
    ).toVar()

    const turn = u.clock.mul(0.35)
    const axis = vec2(cos(turn), sin(turn)).toVar()
    const mw = max(u.magnet.w, 0.0001)
    const lobe = dot(dp, axis).div(mw).toVar()
    const side = dot(dp, vec2(axis.y.negate(), axis.x)).div(mw)
    const purity = vec3(lobe, lobe.mul(-0.35).add(side.mul(0.6)), lobe.negate())
    level.mulAssign(
      purity.mul(u.purity).mul(fall).mul(u.magnet.z).mul(0.9).add(1),
    )

    const glow = glowMap
      .sample(vec2(uv.x, float(1).sub(uv.y)))
      .level(0)
      .r.mul(u.bloom)
      .toVar()
    const wave = sin(frag.y.sub(u.clock.mul(0.09)).mul(TAU)).mul(0.5).add(0.5)
    const hum = float(1).sub(
      u.interference.mul(0.24).mul(smoothstep(0.2, 1, wave)),
    )
    const flick = hash(vec2(floor(u.clock.mul(60)), 7.3))
      .sub(0.5)
      .mul(u.flicker)
      .mul(0.1)
      .add(1)
    const grain = hash(px.add(fract(u.clock).mul(173))).sub(0.5)
    const v = frag.sub(0.5)
    const vignette = mix(
      1,
      smoothstep(0, 1, float(1).sub(dot(v, v).mul(2)).clamp(0, 1)),
      u.vignette,
    )
    const gain = u.brightness
      .mul(hum)
      .mul(flick)
      .mul(vignette)
      .mul(blank)
      .mul(u.gain)
      .mul(u.warm)
      .toVar()

    const snow = hash(
      floor(px.div(u.pixel.mul(1.5))).add(fract(u.clock.mul(13.7)).mul(91)),
    ).toVar()
    level.assign(mix(level, vec3(snow.mul(snow).mul(1.15)), u.static))
    level.mulAssign(gain.mul(grain.mul(u.noise).mul(2).add(1)))
    level.mulAssign(maskAt(px))
    glow.mulAssign(gain.mul(shape).mul(float(1).sub(u.focus).mul(0.6).add(1)))
    level.mulAssign(shape)

    const color = vec3(0).toVar()
    const alpha = float(0).toVar()
    const top = (c: N): N => max(max(c.r, c.g), c.b)
    If(u.light.lessThan(0.5), () => {
      const cov = level.clamp(0, 1).toVar()
      const lit = phosphor(cov)
        .add(u.color.mul(glow).mul(0.5).mul(vec3(1).sub(cov)))
        .toVar()
      const excess = max(level.sub(1.1), vec3(0))
      lit.addAssign(vec3(1).sub(lit).mul(vec3(1).sub(exp(excess.mul(-0.6)))))
      lit.assign(lit.clamp(0, 1))
      const over = u.background.add(lit.mul(vec3(1).sub(u.background)))
      color.assign(mix(lit, over, u.opaque))
      alpha.assign(top(lit))
    }).Else(() => {
      const cov = level.mul(0.86).clamp(0, 0.88).toVar()
      cov.addAssign(glow.mul(0.12).clamp(0, 0.2).mul(vec3(1).sub(cov)))
      color.assign(mix(u.color.mul(cov), mix(u.background, u.color, cov), u.opaque))
      alpha.assign(top(cov))
    })
    return vec4(color, mix(alpha, 1, u.opaque))
  })()
}

function makeTarget() {
  const t = new THREE.RenderTarget(1, 1, { depthBuffer: false })
  t.texture.colorSpace = THREE.NoColorSpace
  t.texture.generateMipmaps = false
  return t
}

export class CrtRenderer {
  readonly u = makeUniforms()
  private readonly renderer: THREE.WebGPURenderer
  private readonly cells = [makeTarget(), makeTarget()]
  private readonly glows = [makeTarget(), makeTarget()]
  private readonly cellMap: N = texture(this.cells[0].texture)
  private readonly previousMap: N = texture(this.cells[1].texture)
  private readonly blurMap: N = texture(this.glows[0].texture)
  private readonly blurDir: N = uniform(v2())
  private readonly quad = new THREE.QuadMesh(new THREE.NodeMaterial())
  private readonly content = this.material(contentNode(this.u, this.previousMap))
  private readonly glow = this.material(glowNode(this.u, this.cellMap))
  private readonly blur = this.material(
    blurNode(this.u, this.blurMap, this.blurDir),
  )
  private readonly display = this.material(
    displayNode(this.u, this.cellMap, texture(this.glows[0].texture)),
  )
  private flip = 0

  constructor(canvas: HTMLCanvasElement, onLost: () => void) {
    this.renderer = new THREE.WebGPURenderer({
      canvas,
      alpha: true,
      antialias: false,
      depth: false,
      powerPreference: "high-performance",
    })
    // The shaders already produce display-ready colour.
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    this.renderer.toneMapping = THREE.NoToneMapping
    this.renderer.onDeviceLost = onLost
  }

  private material(node: N) {
    const m = new THREE.NodeMaterial()
    m.fragmentNode = node
    m.blending = THREE.NoBlending
    m.depthTest = false
    m.depthWrite = false
    return m
  }

  async init() {
    await this.renderer.init()
  }

  setSize(width: number, height: number) {
    this.renderer.setPixelRatio(1)
    this.renderer.setSize(width, height, false)
  }

  setGrid(cols: number, rows: number) {
    const { x, y } = this.u.grid.value
    if (x === cols && y === rows) return
    this.u.grid.value.set(cols, rows)
    for (const c of this.cells) {
      c.setSize(cols, rows)
      this.renderer.setRenderTarget(c)
      this.renderer.clear()
    }
    this.renderer.setRenderTarget(null)
  }

  setGlowSize(width: number, height: number) {
    this.u.glowSize.value.set(width, height)
    for (const g of this.glows) g.setSize(width, height)
  }

  render() {
    const previous = this.cells[this.flip]
    const next = this.cells[1 - this.flip]
    this.flip = 1 - this.flip
    this.previousMap.value = previous.texture
    this.cellMap.value = next.texture
    const [a, b] = this.glows
    this.draw(this.content, next)
    this.draw(this.glow, a)
    this.blurMap.value = a.texture
    this.blurDir.value.set(1, 0)
    this.draw(this.blur, b)
    this.blurMap.value = b.texture
    this.blurDir.value.set(0, 1)
    this.draw(this.blur, a)
    this.draw(this.display, null)
  }

  private draw(material: THREE.NodeMaterial, target: THREE.RenderTarget | null) {
    this.quad.material = material
    this.renderer.setRenderTarget(target)
    this.quad.render(this.renderer)
  }

  dispose() {
    for (const t of [...this.cells, ...this.glows]) t.dispose()
    for (const m of [this.content, this.glow, this.blur, this.display]) m.dispose()
    this.renderer.dispose()
  }
}
