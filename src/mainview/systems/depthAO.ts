import * as THREE from "three"
import { Pass, FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js"

const VERT = `
precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`

const FRAG = `
precision highp float;
precision highp int;
uniform highp sampler2D tDepth;
uniform vec4 proj;
uniform vec2 size, jitter;
uniform float radius, intensity, phase;
uniform int taps;
out vec4 outColor;

vec3 viewPos(ivec2 p, out bool sky) {
  p = clamp(p, ivec2(0), ivec2(size) - 1);
  float d = texelFetch(tDepth, p, 0).x;
  sky = d >= 0.99999;
  float zv = -proj.w / (d * 2.0 - 1.0 + proj.z);
  // Texel p holds the scene at (p + 0.5 + jitter): reconstruct geometry from the
  // unjittered position so the AO does not shift with the sub-pixel jitter.
  vec2 ndc = (vec2(p) + 0.5 + jitter) / size * 2.0 - 1.0;
  return vec3(ndc / proj.xy * (-zv), zv);
}

void main() {
  ivec2 ip = ivec2(gl_FragCoord.xy) * 2;
  bool sky, s;
  vec3 p = viewPos(ip, sky);
  float dist = -p.z;
  if (sky || dist > 80.0) { outColor = vec4(1.0); return; }
  float rpx = radius * proj.y * size.y * 0.5 / dist;
  if (rpx < 1.5) { outColor = vec4(1.0); return; }
  rpx = min(rpx, 48.0);

  vec3 pl = viewPos(ip + ivec2(-1, 0), s), pr = viewPos(ip + ivec2(1, 0), s);
  vec3 pu = viewPos(ip + ivec2(0, 1), s), pd = viewPos(ip + ivec2(0, -1), s);
  vec3 dx = abs(pr.z - p.z) < abs(p.z - pl.z) ? pr - p : p - pl;
  vec3 dy = abs(pu.z - p.z) < abs(p.z - pd.z) ? pu - p : p - pd;
  vec3 n = normalize(cross(dx, dy));
  if (n.z < 0.0) n = -n;

  // Interleaved gradient noise. phase = 0 gives a fixed pattern (no upscaler);
  // with the temporal upscaler phase changes every frame so the noise is
  // averaged through the history instead of sitting fixed on the screen while
  // the scene moves underneath it.
  float ign = fract(52.9829189 * fract(dot(vec2(ip) + phase * 5.588238, vec2(0.06711056, 0.00583715))));
  float a0 = ign * 6.2831853;
  float occ = 0.0;
  int N = taps;
  for (int i = 0; i < N; i++) {
    float t = (float(i) + 0.5) / float(N);
    float ang = a0 + t * 6.2831853 * 3.0;
    float r = (0.15 + 0.85 * t) * rpx;
    ivec2 q = ip + ivec2(floor(vec2(cos(ang), sin(ang)) * r + 0.5));
    vec3 sp = viewPos(q, s);
    vec3 v = sp - p;
    float d2 = dot(v, v);
    float vn = dot(v, n) - 0.03 * dist * 0.1;
    occ += max(vn, 0.0) / (d2 + 0.01 * radius * radius) * radius
         * (1.0 - clamp(d2 / (4.0 * radius * radius), 0.0, 1.0));
  }
  float ao = 1.0 - clamp(intensity * occ / float(N) * 2.0, 0.0, 0.85);
  ao = mix(1.0, ao, 1.0 - smoothstep(40.0, 80.0, dist));
  outColor = vec4(ao, 0.0, 0.0, 1.0);
}
`

// Temporal accumulation of the noisy AO: reprojects last frame's AO (with depth
// rejection) so the result is stable under camera motion and sub-pixel jitter.
// .r = AO, .g = view distance (for next frame's rejection test).
const TEMPORAL_FRAG = `
precision highp float;
precision highp int;
uniform highp sampler2D tDepth;
uniform sampler2D tRaw, tHist;
uniform vec4 proj;
uniform vec2 size, aoSize;
uniform mat4 invVPu, prevVPu;
uniform float histOn;
out vec4 outColor;
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy);
  ivec2 mxq = ivec2(aoSize) - 1;
  float ao = texelFetch(tRaw, q, 0).r;
  float d = texelFetch(tDepth, clamp(q * 2, ivec2(0), ivec2(size) - 1), 0).x;
  bool sky = d >= 0.99999;
  float dist = sky ? 1e4 : proj.w / (d * 2.0 - 1.0 + proj.z);
  float res = ao;
  if (histOn > 0.5 && !sky) {
    vec2 ndc = (vec2(q) * 2.0 + 1.0) / size * 2.0 - 1.0;
    vec4 w = invVPu * vec4(ndc, d * 2.0 - 1.0, 1.0);
    w /= w.w;
    vec4 pc = prevVPu * w;
    vec2 puv = (pc.xy / pc.w) * 0.5 + 0.5;
    if (pc.w > 0.0 && all(greaterThan(puv, vec2(0.0))) && all(lessThan(puv, vec2(1.0)))) {
      vec2 h = texture(tHist, puv).rg;
      float rel = abs(h.g - pc.w) / pc.w;
      float conf = 1.0 - smoothstep(0.02, 0.06, rel);
      float lo = ao, hi = ao;
      for (int y = -1; y <= 1; y++)
        for (int x = -1; x <= 1; x++) {
          float v = texelFetch(tRaw, clamp(q + ivec2(x, y), ivec2(0), mxq), 0).r;
          lo = min(lo, v); hi = max(hi, v);
        }
      float hc = clamp(h.r, lo - 0.06, hi + 0.06);
      res = mix(ao, hc, conf * 0.92);
    }
  }
  outColor = vec4(res, dist, 0.0, 1.0);
}
`

const COPY_FRAG = `
precision highp float;
precision highp int;
uniform highp sampler2D tDepth;
out vec4 outColor;
void main() {
  outColor = vec4(texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).x);
}
`

// Neutral AO (1.0 = no occlusion). Written every frame *before* sampling any
// depth so a missing, stale or wrong-sized depth texture can only ever leave
// the scene unoccluded — never black.
const CLEAR_FRAG = `
precision highp float;
out vec4 outColor;
void main() { outColor = vec4(1.0); }
`

export class DepthAOPass extends Pass {
  private readonly mat: THREE.RawShaderMaterial
  private readonly quad: FullScreenQuad
  private raw: THREE.WebGLRenderTarget | null = null
  private outs: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null
  private latest = 0
  private hasHist = false
  private readonly prevVP = new THREE.Matrix4()
  private motionVP: THREE.Matrix4 | null = null
  private motionJ: THREE.Vector2 | null = null
  private depthCopy: THREE.WebGLRenderTarget | null = null
  private readonly copyMat: THREE.RawShaderMaterial
  private readonly copyQuad: FullScreenQuad
  private readonly clearMat: THREE.RawShaderMaterial
  private readonly clearQuad: FullScreenQuad
  private readonly tMat: THREE.RawShaderMaterial
  private readonly tQuad: FullScreenQuad

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly getDepth: () => THREE.DepthTexture | null,
  ) {
    super()
    this.mat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        tDepth: { value: null },
        proj: { value: new THREE.Vector4() },
        size: { value: new THREE.Vector2(1, 1) },
        jitter: { value: new THREE.Vector2() },
        radius: { value: 0.6 },
        intensity: { value: 0 },
        phase: { value: 0 },
        taps: { value: 12 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
    })
    this.tMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        tDepth: { value: null },
        tRaw: { value: null },
        tHist: { value: null },
        proj: { value: this.mat.uniforms.proj.value },
        size: { value: new THREE.Vector2(1, 1) },
        aoSize: { value: new THREE.Vector2(1, 1) },
        invVPu: { value: new THREE.Matrix4() },
        prevVPu: { value: new THREE.Matrix4() },
        histOn: { value: 0 },
      },
      vertexShader: VERT,
      fragmentShader: TEMPORAL_FRAG,
      depthTest: false,
      depthWrite: false,
    })
    this.copyMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { tDepth: { value: null } },
      vertexShader: VERT,
      fragmentShader: COPY_FRAG,
      depthTest: false,
      depthWrite: false,
    })
    this.clearMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: VERT,
      fragmentShader: CLEAR_FRAG,
      depthTest: false,
      depthWrite: false,
    })
    this.quad = new FullScreenQuad(this.mat)
    this.tQuad = new FullScreenQuad(this.tMat)
    this.copyQuad = new FullScreenQuad(this.copyMat)
    this.clearQuad = new FullScreenQuad(this.clearMat)
  }

  /** With the temporal upscaler: accumulate AO over frames (needs its jitter + unjittered view-projection). */
  animate = false
  private frame = 0

  setMotion(jitter: THREE.Vector2, unjitteredVP: THREE.Matrix4) {
    this.motionJ = jitter
    this.motionVP = unjitteredVP
  }

  reset() {
    this.hasHist = false
  }

  set intensity(v: number) {
    this.mat.uniforms.intensity.value = v
  }

  setSize() {}

  get depthTexture(): THREE.Texture | null {
    return this.depthCopy ? this.depthCopy.texture : null
  }

  get texture(): THREE.Texture | null {
    return this.outs ? this.outs[this.latest].texture : null
  }

  /** (e10, e14) etc. packed as the AO shader expects; shared with the final pass. */
  get projVec(): THREE.Vector4 {
    return this.mat.uniforms.proj.value
  }

  render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ) {
    this.needsSwap = false
    const w = readBuffer.width,
      h = readBuffer.height
    const aw = Math.max(1, (w + 1) >> 1),
      ah = Math.max(1, (h + 1) >> 1)
    if (!this.outs || this.outs[0].width !== aw || this.outs[0].height !== ah) {
      this.outs?.forEach((t) => t.dispose())
      this.raw?.dispose()
      const mk = () =>
        new THREE.WebGLRenderTarget(aw, ah, {
          type: THREE.HalfFloatType,
          format: THREE.RGBAFormat,
          depthBuffer: false,
        })
      this.outs = [mk(), mk()]
      this.raw = mk()
      this.hasHist = false
    }
    if (
      !this.depthCopy ||
      this.depthCopy.width !== w ||
      this.depthCopy.height !== h
    ) {
      this.depthCopy?.dispose()
      this.depthCopy = new THREE.WebGLRenderTarget(w, h, {
        type: THREE.FloatType,
        format: THREE.RedFormat,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: false,
      })
    }
    const outs = this.outs!
    const rdIdx = this.latest
    const wrIdx = 1 - rdIdx
    // Neutralise the target before doing anything that can bail out.
    renderer.setRenderTarget(outs[wrIdx])
    this.clearQuad.render(renderer)
    this.latest = wrIdx
    const depth = this.getDepth()
    if (!depth) {
      this.hasHist = false
      return
    }
    const dim = depth.image as { width?: number; height?: number } | undefined
    if (dim && (dim.width !== w || dim.height !== h)) {
      this.hasHist = false
      return
    }
    this.copyMat.uniforms.tDepth.value = depth
    renderer.setRenderTarget(this.depthCopy)
    this.copyQuad.render(renderer)
    const temporal = this.animate && !!this.motionVP && !!this.motionJ
    const u = this.mat.uniforms
    u.tDepth.value = depth
    const e = this.camera.projectionMatrix.elements
    u.proj.value.set(e[0], e[5], e[10], e[14])
    u.size.value.set(w, h)
    if (temporal) u.jitter.value.copy(this.motionJ!)
    else u.jitter.value.set(0, 0)
    u.phase.value = temporal ? this.frame++ % 16 : 0
    u.taps.value = temporal ? 10 : 12
    renderer.setRenderTarget(temporal ? this.raw : outs[wrIdx])
    this.quad.render(renderer)
    if (!temporal) {
      this.hasHist = false
      return
    }
    const t = this.tMat.uniforms
    t.tDepth.value = depth
    t.tRaw.value = this.raw!.texture
    t.tHist.value = outs[rdIdx].texture
    t.size.value.set(w, h)
    t.aoSize.value.set(aw, ah)
    t.invVPu.value.copy(this.motionVP!).invert()
    t.prevVPu.value.copy(this.prevVP)
    t.histOn.value = this.hasHist ? 1 : 0
    renderer.setRenderTarget(outs[wrIdx])
    this.tQuad.render(renderer)
    this.prevVP.copy(this.motionVP!)
    this.hasHist = true
  }

  dispose() {
    this.outs?.forEach((t) => t.dispose())
    this.raw?.dispose()
    this.depthCopy?.dispose()
    this.copyMat.dispose()
    this.copyQuad.dispose()
    this.clearMat.dispose()
    this.clearQuad.dispose()
    this.mat.dispose()
    this.quad.dispose()
    this.tMat.dispose()
    this.tQuad.dispose()
  }
}
