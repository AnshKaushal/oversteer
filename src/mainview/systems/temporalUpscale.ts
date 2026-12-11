import * as THREE from "three"
import { Pass, FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js"
import { RCAS_SHARPNESS } from "./upscalePass"

const VERT = `
precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`

const RESOLVE_FRAG = `
precision highp float;
precision highp int;
uniform highp sampler2D tCur, tDepth, tHist, tVel, tPrevDepth;
uniform vec2 srcSize, outSize, jitter;
uniform mat4 invVPu, prevVPu;
uniform float histOn, motionK, velOn, camNear, camFar;
out vec4 outColor;

vec4 cur(ivec2 p) {
  return texelFetch(tCur, clamp(p, ivec2(0), ivec2(srcSize) - 1), 0);
}
float dep(ivec2 p) {
  return texelFetch(tDepth, clamp(p, ivec2(0), ivec2(srcSize) - 1), 0).x;
}
// Catmull-Rom history fetch (5 bilinear taps) keeps accumulated detail sharp.
vec4 histCR(vec2 uv) {
  vec2 pos = uv * outSize;
  vec2 tc1 = floor(pos - 0.5) + 0.5;
  vec2 f = pos - tc1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 t0 = (tc1 - 1.0) / outSize, t3 = (tc1 + 2.0) / outSize;
  vec2 t12 = (tc1 + w2 / w12) / outSize;
  vec4 r = texture(tHist, vec2(t12.x, t0.y)) * (w12.x * w0.y)
         + texture(tHist, vec2(t0.x, t12.y)) * (w0.x * w12.y)
         + texture(tHist, vec2(t12.x, t12.y)) * (w12.x * w12.y)
         + texture(tHist, vec2(t3.x, t12.y)) * (w3.x * w12.y)
         + texture(tHist, vec2(t12.x, t3.y)) * (w12.x * w3.y);
  float ws = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(r / ws, 0.0);
}

vec3 toYC(vec3 c) {
  return vec3(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}
vec3 fromYC(vec3 y) {
  return vec3(y.x + y.y - y.z, y.x + y.z, y.x - y.y - y.z);
}
// Pull p toward the box centre until it touches the box (keeps hue, unlike a per-channel clamp).
vec3 clipToBox(vec3 p, vec3 lo, vec3 hi) {
  vec3 ctr = 0.5 * (lo + hi), ext = 0.5 * (hi - lo) + 1e-4;
  vec3 v = p - ctr;
  vec3 a = abs(v / ext);
  float m = max(a.x, max(a.y, a.z));
  return m > 1.0 ? ctr + v / m : p;
}

float linZ(float ndcZ) {
  return 2.0 * camNear * camFar / (camFar + camNear - ndcZ * (camFar - camNear));
}
float prevDep(ivec2 p) {
  return texelFetch(tPrevDepth, clamp(p, ivec2(0), ivec2(srcSize) - 1), 0).x;
}

// Polynomial Lanczos-2 (FSR 1 approximation): no trig, exact zero at |x| >= 2.
float lanczos2(float x) {
  float x2 = min(x * x, 4.0);
  float a = 0.4 * x2 - 1.0, b = 0.25 * x2 - 1.0;
  return (1.5625 * a * a - 0.5625) * b * b;
}

void main() {
  // This output pixel's centre, in unjittered internal-pixel units. Internal
  // texel i holds the scene at (i + 0.5 + jitter).
  vec2 q = gl_FragCoord.xy * (srcSize / outSize);
  ivec2 c0 = ivec2(floor(q - jitter));

  float accA = 0.0;
  vec3 acc = vec3(0.0), m1 = vec3(0.0), m2 = vec3(0.0);
  vec3 mn = vec3(1e9), mx = vec3(-1e9);
  vec3 m1y = vec3(0.0), m2y = vec3(0.0), mny = vec3(1e9), mxy = vec3(-1e9);
  float wsum = 0.0, nearest = 2.0;
  float velZ = 2.0;
  vec2 vel = vec2(0.0);
  ivec2 nearestP = c0;
  // Separable Lanczos weights, computed once per axis (3 taps each).
  vec2 f0 = (vec2(c0) + 0.5 + jitter) - q;
  float wX[3], wY[3];
  for (int i = 0; i < 3; i++) {
    wX[i] = lanczos2(f0.x + float(i - 1));
    wY[i] = lanczos2(f0.y + float(i - 1));
  }
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 p = c0 + ivec2(x, y);
      vec4 c4 = cur(p);
      vec3 c = c4.rgb;
      // Lanczos-2 reconstruction (separable) over the jittered sample positions.
      float w = wX[x + 1] * wY[y + 1];
      acc += c * w; accA += c4.a * w; wsum += w;
      vec3 cy = toYC(c);
      m1y += cy; m2y += cy * cy;
      mny = min(mny, cy); mxy = max(mxy, cy);
      mn = min(mn, c); mx = max(mx, c);
      float dz = dep(p);
      if (dz < nearest) { nearest = dz; nearestP = p; }
      if (velOn > 0.5) {
        // Moving-object velocity, accepted only where the velocity pass drew the
        // visible surface (its stored depth matches the scene depth).
        vec4 v4 = texelFetch(tVel, clamp(p, ivec2(0), ivec2(srcSize) - 1), 0);
        if (v4.a > 0.5 && abs(v4.b - dz) < 1.5e-4 && dz < velZ) { velZ = dz; vel = v4.rg; }
      }
    }
  }
  // Lanczos has negative lobes: clamp to the local range to avoid ringing.
  vec3 curC = clamp(acc / max(wsum, 1e-5), mn, mx);
  float curA = accA / max(wsum, 1e-5);
  vec3 mean = m1y / 9.0;
  vec3 sd = sqrt(max(m2y / 9.0 - mean * mean, 0.0));
  vec3 curY = toYC(curC);

  float a = 1.0;
  vec3 res = curC;
  float resA = curA;
  if (histOn > 0.5) {
    // Reproject this output pixel's own (unjittered) position, using the
    // closest neighbouring depth so edges follow the foreground. Using the
    // nearest texel's position instead makes the sample point hop around with
    // the jitter and the whole image wiggles.
    vec2 ndc = gl_FragCoord.xy / outSize * 2.0 - 1.0;
    vec4 w = invVPu * vec4(ndc, nearest * 2.0 - 1.0, 1.0);
    w /= w.w;
    vec4 pc = prevVPu * w;
    vec2 puv = (pc.xy / pc.w) * 0.5 + 0.5;
    // Dynamic object: previous position = current uv minus its own motion.
    if (velZ < 1.5) puv = gl_FragCoord.xy / outSize - vel;
    if (all(greaterThan(puv, vec2(0.0))) && all(lessThan(puv, vec2(1.0))) && pc.w > 0.0) {
      vec4 h4 = histCR(puv);
      // Depth clip: the surface now here must have existed at puv last frame.
      // Static surfaces only (dynamic ones use their own velocity).
      float disocc = 0.0;
      if (velZ > 1.5) {
        float expected = linZ(pc.z / pc.w);
        ivec2 pp = ivec2(puv * srcSize);
        float best = 1e9;
        for (int i = 0; i < 5; i++) {
          ivec2 o = i == 0 ? ivec2(0) : i == 1 ? ivec2(-1, 0) : i == 2 ? ivec2(1, 0) : i == 3 ? ivec2(0, -1) : ivec2(0, 1);
          best = min(best, abs(linZ(prevDep(pp + o) * 2.0 - 1.0) - expected) / expected);
        }
        disocc = smoothstep(0.05, 0.2, best);
      }
      vec3 h = h4.rgb;
      // Clamp to the local colour range (variance box inside min/max).
      vec3 hy = toYC(h);
      // YCoCg variance box (inside min/max), then clip toward its centre.
      // Thin bright/dark lines (wires, poles) are under-sampled: widen the box so
      // accumulated detail is not clipped away every frame.
      float thin = clamp((mxy.x - mny.x) / (mean.x + 0.05) - 0.6, 0.0, 1.0);
      float gam = 1.75 + 1.25 * thin;
      vec3 lo = mean - gam * sd, hi = mean + gam * sd;
      lo = min(lo, curY); hi = max(hi, curY);
      lo = max(lo, mny - 0.03 - 0.05 * thin); hi = min(hi, mxy + 0.03 + 0.05 * thin);
      vec3 hcy = clipToBox(hy, min(lo, hi), max(lo, hi));
      vec3 hc = max(fromYC(hcy), 0.0);
      float clipped = clamp(length(hy - hcy) * 4.0, 0.0, 1.0);
      float motion = length((puv - gl_FragCoord.xy / outSize) * outSize);
      // Less history when it was clamped hard or the pixel moved a lot.
      // Shading change (lights, rain streaks): history luma far from current luma.
      float shade = clamp(abs(hy.x - curY.x) / (hy.x + 0.1) - 0.6, 0.0, 1.0) * (1.0 - thin);
      a = clamp(0.08 + clipped * 0.35 + shade * 0.25 + motion * motionK, 0.08, 1.0);
      a = max(a, disocc);
      res = mix(hc, curC, a);
      resA = mix(h4.a, curA, a);
    }
  }
  outColor = vec4(res, resA);
}
`

const RCAS_FRAG = `
precision highp float;
precision highp int;
uniform highp sampler2D tDiffuse;
uniform vec2 outSize;
uniform float rcasCon;
out vec4 outColor;
vec3 ld(ivec2 p) {
  return texelFetch(tDiffuse, clamp(p, ivec2(0), ivec2(outSize) - 1), 0).rgb;
}
float ldA(ivec2 p) {
  return texelFetch(tDiffuse, clamp(p, ivec2(0), ivec2(outSize) - 1), 0).a;
}
float lum(vec3 c) { return c.g + 0.5 * (c.r + c.b); }
void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy);
  vec3 e = ld(ip), b = ld(ip + ivec2(0, -1)), d = ld(ip + ivec2(-1, 0));
  vec3 f = ld(ip + ivec2(1, 0)), h = ld(ip + ivec2(0, 1));
  float bL = lum(b), dL = lum(d), eL = lum(e), fL = lum(f), hL = lum(h);
  float nz = 0.25 * (bL + dL + fL + hL) - eL;
  float range = max(max(max(bL, dL), max(eL, fL)), hL) - min(min(min(bL, dL), min(eL, fL)), hL);
  nz = 1.0 - 0.5 * clamp(abs(nz) / max(range, 1e-5), 0.0, 1.0);
  vec3 mn4 = min(min(b, d), min(f, h)), mx4 = max(max(b, d), max(f, h));
  vec3 hitMin = min(mn4, e) / max(4.0 * mx4, vec3(1e-5));
  vec3 hitMax = (1.0 - max(mx4, e)) / min(4.0 * mn4 - 4.0, vec3(-1e-5));
  vec3 l3 = max(-hitMin, hitMax);
  float lobe = max(-0.1875, min(max(max(l3.r, l3.g), l3.b), 0.0)) * rcasCon * nz;
  outColor = vec4(clamp((lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0), 0.0, 1.0), ldA(ip));
}
`

const halton = (i: number, b: number) => {
  let f = 1,
    r = 0
  for (let n = i; n > 0; n = Math.floor(n / b)) {
    f /= b
    r += f * (n % b)
  }
  return r
}
const VEL_LAYER = 6

const VEL_VERT = `
uniform mat4 unjVP, prevVPu, prevModel;
varying vec4 vCur, vPrev;
varying float vZ;
void main() {
  vec4 lp = vec4(position, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * lp;
  vCur = unjVP * modelMatrix * lp;
  vPrev = prevVPu * prevModel * lp;
}
`
const VEL_FRAG = `
varying vec4 vCur, vPrev;
void main() {
  vec2 a = vCur.xy / vCur.w, b = vPrev.xy / vPrev.w;
  gl_FragColor = vec4((a - b) * 0.5, gl_FragCoord.z, 1.0);
}
`

const JITTER_SCALE = 1.0

export class TemporalUpscalePass extends Pass {
  private readonly resMat: THREE.RawShaderMaterial
  private readonly rcasMat: THREE.RawShaderMaterial
  private readonly resQuad: FullScreenQuad
  private readonly rcasQuad: FullScreenQuad
  private hist: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null
  private cur = 0
  private frame = 0
  private phases = 16
  private hasHist = false
  private readonly unjVP = new THREE.Matrix4()
  private readonly prevVP = new THREE.Matrix4()
  private readonly proj = new THREE.Matrix4()
  private srcW = 1
  private srcH = 1
  readonly jitter = new THREE.Vector2()
  get unjitteredVP(): THREE.Matrix4 {
    return this.unjVP
  }

  private readonly prevDepthRT = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
  })
  private readonly copyMat = new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { tDepth: { value: null } },
    vertexShader: VERT,
    fragmentShader: `precision highp float;
precision highp int;
uniform highp sampler2D tDepth;
out vec4 outColor;
void main() { outColor = vec4(texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).x); }`,
    depthTest: false,
    depthWrite: false,
  })
  private readonly copyQuad = new FullScreenQuad(this.copyMat)

  private readonly velTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  })
  private readonly velMat = new THREE.ShaderMaterial({
    uniforms: {
      unjVP: { value: new THREE.Matrix4() },
      prevVPu: { value: new THREE.Matrix4() },
      prevModel: { value: new THREE.Matrix4() },
    },
    vertexShader: VEL_VERT,
    fragmentShader: VEL_FRAG,
    side: THREE.DoubleSide,
  })
  private velRoots: THREE.Object3D[] = []
  private velMeshes: THREE.Mesh[] = []
  private velKey = ""
  private velAge = 0
  private readonly prevModels = new Map<
    THREE.Object3D,
    { m: THREE.Matrix4; f: number }
  >()
  private readonly clr = new THREE.Color()
  private readonly savedMask = new THREE.Layers()

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly getDepth: () => THREE.DepthTexture | null,
    private readonly scene: THREE.Scene,
  ) {
    super()
    const mk = (frag: string, uniforms: Record<string, THREE.IUniform>) =>
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        uniforms,
        vertexShader: VERT,
        fragmentShader: frag,
        depthTest: false,
        depthWrite: false,
      })
    this.resMat = mk(RESOLVE_FRAG, {
      tCur: { value: null },
      tDepth: { value: null },
      tHist: { value: null },
      srcSize: { value: new THREE.Vector2(1, 1) },
      outSize: { value: new THREE.Vector2(1, 1) },
      jitter: { value: this.jitter },
      invVPu: { value: new THREE.Matrix4() },
      prevVPu: { value: new THREE.Matrix4() },
      histOn: { value: 0 },
      motionK: { value: 0.035 },
      tVel: { value: null },
      velOn: { value: 0 },
      tPrevDepth: { value: null },
      camNear: { value: 0.1 },
      camFar: { value: 1000 },
    })
    this.rcasMat = mk(RCAS_FRAG, {
      tDiffuse: { value: null },
      outSize: { value: new THREE.Vector2(1, 1) },
      rcasCon: { value: Math.pow(2, -(RCAS_SHARPNESS + 0.2)) },
    })
    this.resQuad = new FullScreenQuad(this.resMat)
    this.rcasQuad = new FullScreenQuad(this.rcasMat)
  }

  setSizes(srcW: number, srcH: number, outW: number, outH: number) {
    this.srcW = srcW
    this.srcH = srcH
    const n = Math.max(1, outW / srcW)
    this.phases = Math.min(64, Math.max(16, Math.ceil(8 * n * n)))
    this.rcasMat.uniforms.rcasCon.value = Math.min(
      1.0,
      Math.max(0.7, 0.76 + (n - 1.176) * 0.5),
    )
    this.resMat.uniforms.srcSize.value.set(srcW, srcH)
    this.resMat.uniforms.outSize.value.set(outW, outH)
    this.rcasMat.uniforms.outSize.value.set(outW, outH)
    this.velTarget.setSize(srcW, srcH)
    this.prevDepthRT.setSize(srcW, srcH)
    if (
      !this.hist ||
      this.hist[0].width !== outW ||
      this.hist[0].height !== outH
    ) {
      this.hist?.forEach((t) => t.dispose())
      const mk = () =>
        new THREE.WebGLRenderTarget(outW, outH, {
          type: THREE.HalfFloatType,
          depthBuffer: false,
        })
      this.hist = [mk(), mk()]
      this.hasHist = false
    }
  }

  setSize() {}

  setVelocityRoots(roots: readonly THREE.Object3D[]) {
    this.velRoots = roots.slice()
  }

  private refreshVelMeshes() {
    const key = this.velRoots.map((r) => r.id).join(",")
    if (key === this.velKey && ++this.velAge < 60) return
    this.velAge = 0
    this.velKey = key
    for (const m of this.velMeshes) m.layers.disable(VEL_LAYER)
    this.velMeshes.length = 0
    for (const r of this.velRoots)
      r.traverse((o) => {
        const m = o as THREE.Mesh
        if (
          m.isMesh &&
          !(m as any).isSkinnedMesh &&
          !(m as any).isInstancedMesh
        ) {
          m.layers.enable(VEL_LAYER)
          this.velMeshes.push(m)
        }
      })
  }

  private renderVelocity(r: THREE.WebGLRenderer): boolean {
    this.refreshVelMeshes()
    if (this.velMeshes.length === 0) return false
    const vu = this.velMat.uniforms
    vu.unjVP.value.copy(this.unjVP)
    vu.prevVPu.value.copy(this.prevVP)
    const meshes = this.velMeshes
    const saved = meshes.map((m) => m.onBeforeRender)
    const mat = this.velMat
    const frame = this.frame
    for (const m of meshes) {
      m.onBeforeRender = () => {
        const e = this.prevModels.get(m)
        vu.prevModel.value.copy(e && e.f === frame - 1 ? e.m : m.matrixWorld)
        mat.uniformsNeedUpdate = true
      }
    }
    const scene = this.scene
    const prevChildren = scene.children
    scene.children = this.velRoots as THREE.Object3D[]
    const prevOverride = scene.overrideMaterial
    const prevBg = scene.background
    const prevFog = scene.fog
    const sm = r.shadowMap
    const prevAuto = sm.autoUpdate
    const prevNeeds = sm.needsUpdate
    const prevClear = r.getClearColor(this.clr)
    const prevAlpha = r.getClearAlpha()
    this.savedMask.mask = this.camera.layers.mask
    try {
      this.camera.layers.set(VEL_LAYER)
      scene.overrideMaterial = this.velMat
      scene.background = null
      scene.fog = null
      sm.autoUpdate = false
      sm.needsUpdate = false
      r.setClearColor(0x000000, 0)
      r.setRenderTarget(this.velTarget)
      r.clear()
      r.render(scene, this.camera)
    } finally {
      meshes.forEach((m, i) => (m.onBeforeRender = saved[i]))
      scene.children = prevChildren
      scene.overrideMaterial = prevOverride
      scene.background = prevBg
      scene.fog = prevFog
      sm.autoUpdate = prevAuto
      sm.needsUpdate = prevNeeds
      r.setClearColor(prevClear, prevAlpha)
      this.camera.layers.mask = this.savedMask.mask
    }
    return true
  }

  private storePrevModels() {
    for (const m of this.velMeshes) {
      let e = this.prevModels.get(m)
      if (!e) this.prevModels.set(m, (e = { m: new THREE.Matrix4(), f: 0 }))
      e.m.copy(m.matrixWorld)
      e.f = this.frame
    }
  }

  reset() {
    this.hasHist = false
  }

  beginFrame(): () => void {
    const i = this.frame % this.phases
    this.jitter.set(
      (halton(i + 1, 2) - 0.5) * JITTER_SCALE,
      (halton(i + 1, 3) - 0.5) * JITTER_SCALE,
    )
    const e = this.camera.projectionMatrix.elements
    const e8 = e[8],
      e9 = e[9]
    this.proj.copy(this.camera.projectionMatrix)
    e[8] += (this.jitter.x * 2) / this.srcW
    e[9] += (this.jitter.y * 2) / this.srcH
    this.camera.updateMatrixWorld()
    const view = this.camera.matrixWorldInverse
    this.unjVP.multiplyMatrices(this.proj, view)
    return () => {
      e[8] = e8
      e[9] = e9
    }
  }

  render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ) {
    if (!this.hist) return
    const rd = this.hist[this.cur]
    const wr = this.hist[1 - this.cur]
    const u = this.resMat.uniforms
    u.tCur.value = readBuffer.texture
    u.tDepth.value = this.getDepth()
    if (!u.tDepth.value) return
    u.tHist.value = rd.texture
    u.tPrevDepth.value = this.prevDepthRT.texture
    u.camNear.value = this.camera.near
    u.camFar.value = this.camera.far
    u.invVPu.value.copy(this.unjVP).invert()
    u.prevVPu.value.copy(this.prevVP)
    u.histOn.value = this.hasHist ? 1 : 0
    u.velOn.value = this.hasHist && this.renderVelocity(renderer) ? 1 : 0
    u.tVel.value = this.velTarget.texture
    renderer.setRenderTarget(wr)
    this.resQuad.render(renderer)
    this.rcasMat.uniforms.tDiffuse.value = wr.texture
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
    this.rcasQuad.render(renderer)
    this.copyMat.uniforms.tDepth.value = u.tDepth.value
    renderer.setRenderTarget(this.prevDepthRT)
    this.copyQuad.render(renderer)
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
    this.storePrevModels()
    this.cur = 1 - this.cur
    this.prevVP.copy(this.unjVP)
    this.hasHist = true
    this.frame++
  }

  dispose() {
    this.hist?.forEach((t) => t.dispose())
    this.velTarget.dispose()
    this.prevDepthRT.dispose()
    this.copyMat.dispose()
    this.copyQuad.dispose()
    this.velMat.dispose()
    this.resMat.dispose()
    this.rcasMat.dispose()
    this.resQuad.dispose()
    this.rcasQuad.dispose()
  }
}
