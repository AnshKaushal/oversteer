import * as THREE from "three"
import { Pass, FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js"

// Port of Three.js FSR1Node (three/examples/jsm/tsl/display/FSR1Node.js)
// EASU (Edge-Adaptive Spatial Upsampling) + RCAS (Robust Contrast-Adaptive Sharpening).
// Official node is TSL/WebGPU-only; this is the same algorithm as a WebGL Pass.

const VERT = `
precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`

const EASU_FRAG = `
precision highp float;
precision highp int;
uniform highp sampler2D tDiffuse;
uniform vec2 srcSize;
uniform vec2 outSize;
out vec4 outColor;

vec4 ld(ivec2 p) {
  return texelFetch(tDiffuse, clamp(p, ivec2(0), ivec2(srcSize) - 1), 0);
}
float lum(vec3 c) { return c.g + 0.5 * (c.r + c.b); }

void accEdge(inout vec2 dir, inout float len, float w,
             float aL, float bL, float cL, float dL, float eL) {
  float dc = dL - cL;
  float cb = cL - bL;
  float dirX = dL - bL;
  float lenX = max(abs(dc), abs(cb));
  float sLenX = abs(dirX) / max(lenX, 1.0 / 65536.0);
  sLenX = clamp(sLenX, 0.0, 1.0);
  dir.x += dirX * w;
  len += sLenX * sLenX * w;

  float ec = eL - cL;
  float ca = cL - aL;
  float dirY = eL - aL;
  float lenY = max(abs(ec), abs(ca));
  float sLenY = abs(dirY) / max(lenY, 1.0 / 65536.0);
  sLenY = clamp(sLenY, 0.0, 1.0);
  dir.y += dirY * w;
  len += sLenY * sLenY * w;
}

void tap(inout vec4 aC, inout float aW, vec2 off, vec2 dir, vec2 len2,
         float lob, float clp, vec4 c) {
  float vx = off.x * dir.x + off.y * dir.y;
  float vy = -off.x * dir.y + off.y * dir.x;
  float sx = vx * len2.x;
  float sy = vy * len2.y;
  float d2 = min(sx * sx + sy * sy, clp);
  float wB = d2 * (2.0 / 5.0) - 1.0;
  float wA = d2 * lob - 1.0;
  wB = wB * wB * (25.0 / 16.0) - (25.0 / 16.0 - 1.0);
  float w = wB * (wA * wA);
  aC += c * w;
  aW += w;
}

void main() {
  vec2 scale = srcSize / outSize;
  vec2 pp = (gl_FragCoord.xy - 0.5) * scale + (0.5 * scale - 0.5);
  vec2 f = fract(pp);
  ivec2 o = ivec2(floor(pp));

  vec4 sB = ld(o + ivec2(0, -1));
  vec4 sC = ld(o + ivec2(1, -1));
  vec4 sE = ld(o + ivec2(-1, 0));
  vec4 sF = ld(o + ivec2(0, 0));
  vec4 sG = ld(o + ivec2(1, 0));
  vec4 sH = ld(o + ivec2(2, 0));
  vec4 sI = ld(o + ivec2(-1, 1));
  vec4 sJ = ld(o + ivec2(0, 1));
  vec4 sK = ld(o + ivec2(1, 1));
  vec4 sL = ld(o + ivec2(2, 1));
  vec4 sN = ld(o + ivec2(0, 2));
  vec4 sO = ld(o + ivec2(1, 2));

  float bL = lum(sB.rgb), cL = lum(sC.rgb);
  float eL = lum(sE.rgb), fL = lum(sF.rgb), gL = lum(sG.rgb), hL = lum(sH.rgb);
  float iL = lum(sI.rgb), jL = lum(sJ.rgb), kL = lum(sK.rgb), lL = lum(sL.rgb);
  float nL = lum(sN.rgb), oL = lum(sO.rgb);

  vec2 dir = vec2(0.0);
  float len = 0.0;

  float w0 = (1.0 - f.x) * (1.0 - f.y);
  float w1 = f.x * (1.0 - f.y);
  float w2 = (1.0 - f.x) * f.y;
  float w3 = f.x * f.y;

  accEdge(dir, len, w0, bL, eL, fL, gL, jL);
  accEdge(dir, len, w1, cL, fL, gL, hL, kL);
  accEdge(dir, len, w2, fL, iL, jL, kL, nL);
  accEdge(dir, len, w3, gL, jL, kL, lL, oL);

  float dirSq = dir.x * dir.x + dir.y * dir.y;
  bool zro = dirSq < (1.0 / 32768.0);
  float rDirLen = 1.0 / sqrt(max(dirSq, 1.0 / 32768.0));
  if (zro) { dir.x = 1.0; rDirLen = 1.0; }
  dir *= rDirLen;

  len = len * 0.5;
  len = len * len;

  float stretch = (dir.x * dir.x + dir.y * dir.y) / max(max(abs(dir.x), abs(dir.y)), 1e-6);
  vec2 len2 = vec2(1.0 + (stretch - 1.0) * len, 1.0 - 0.5 * len);
  float lob = 0.5 + (0.25 - 0.04 - 0.5) * len;
  float clp = 1.0 / lob;

  vec4 aC = vec4(0.0);
  float aW = 0.0;
  tap(aC, aW, vec2(0.0, -1.0) - f, dir, len2, lob, clp, sB);
  tap(aC, aW, vec2(1.0, -1.0) - f, dir, len2, lob, clp, sC);
  tap(aC, aW, vec2(-1.0, 0.0) - f, dir, len2, lob, clp, sE);
  tap(aC, aW, vec2(0.0, 0.0) - f, dir, len2, lob, clp, sF);
  tap(aC, aW, vec2(1.0, 0.0) - f, dir, len2, lob, clp, sG);
  tap(aC, aW, vec2(2.0, 0.0) - f, dir, len2, lob, clp, sH);
  tap(aC, aW, vec2(-1.0, 1.0) - f, dir, len2, lob, clp, sI);
  tap(aC, aW, vec2(0.0, 1.0) - f, dir, len2, lob, clp, sJ);
  tap(aC, aW, vec2(1.0, 1.0) - f, dir, len2, lob, clp, sK);
  tap(aC, aW, vec2(2.0, 1.0) - f, dir, len2, lob, clp, sL);
  tap(aC, aW, vec2(0.0, 2.0) - f, dir, len2, lob, clp, sN);
  tap(aC, aW, vec2(1.0, 2.0) - f, dir, len2, lob, clp, sO);

  aC /= max(aW, 1e-6);

  vec4 min4 = min(min(sF, sG), min(sJ, sK));
  vec4 max4 = max(max(sF, sG), max(sJ, sK));
  outColor = clamp(aC, min4, max4);
}
`

const RCAS_FRAG = `
precision highp float;
precision highp int;
uniform highp sampler2D tDiffuse;
uniform vec2 outSize;
uniform float rcasCon;
uniform bool denoise;
out vec4 outColor;

vec4 ld(ivec2 p) {
  return texelFetch(tDiffuse, clamp(p, ivec2(0), ivec2(outSize) - 1), 0);
}
float lum(vec3 c) { return c.g + 0.5 * (c.r + c.b); }

void main() {
  ivec2 p = ivec2(floor(gl_FragCoord.xy));
  vec4 e = ld(p);
  vec4 b = ld(p + ivec2(0, -1));
  vec4 d = ld(p + ivec2(-1, 0));
  vec4 f = ld(p + ivec2(1, 0));
  vec4 h = ld(p + ivec2(0, 1));

  float bL = lum(b.rgb), dL = lum(d.rgb), eL = lum(e.rgb);
  float fL = lum(f.rgb), hL = lum(h.rgb);

  vec3 mn4 = min(min(b.rgb, d.rgb), min(f.rgb, h.rgb));
  vec3 mx4 = max(max(b.rgb, d.rgb), max(f.rgb, h.rgb));

  const float RCAS_LIMIT = 0.25 - 1.0 / 16.0;
  vec3 hitMin = min(mn4, e.rgb) / (mx4 * 4.0);
  vec3 hitMax = (vec3(1.0) - max(mx4, e.rgb)) / (mn4 * 4.0 - 4.0);
  vec3 lobeRGB = max(-hitMin, hitMax);
  float lobe = max(-RCAS_LIMIT,
    min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * rcasCon;

  if (denoise) {
    float nz = (bL + dL + fL + hL) * 0.25 - eL;
    float nzRange = max(max(bL, dL), max(eL, max(fL, hL))) -
                     min(min(bL, dL), min(eL, min(fL, hL)));
    float nzFactor = 1.0 - clamp(abs(nz) / max(nzRange, 1.0 / 65536.0), 0.0, 1.0) * 0.5;
    lobe *= nzFactor;
  }

  vec3 result = (b.rgb + d.rgb + f.rgb + h.rgb) * lobe + e.rgb;
  result /= (lobe * 4.0 + 1.0);
  outColor = vec4(clamp(result, 0.0, 1.0), e.a);
}
`

export class UpscalePass extends Pass {
  private readonly easuMat: THREE.RawShaderMaterial
  private readonly rcasMat: THREE.RawShaderMaterial
  private readonly easuQuad: FullScreenQuad
  private readonly rcasQuad: FullScreenQuad
  private rt: THREE.WebGLRenderTarget | null = null

  constructor(denoise = false) {
    super()
    this.easuMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        tDiffuse: { value: null },
        srcSize: { value: new THREE.Vector2(1, 1) },
        outSize: { value: new THREE.Vector2(1, 1) },
      },
      vertexShader: VERT,
      fragmentShader: EASU_FRAG,
      depthTest: false,
      depthWrite: false,
    })
    this.rcasMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: {
        tDiffuse: { value: null },
        outSize: { value: new THREE.Vector2(1, 1) },
        rcasCon: { value: Math.pow(2, -0.2) },
        denoise: { value: denoise },
      },
      vertexShader: VERT,
      fragmentShader: RCAS_FRAG,
      depthTest: false,
      depthWrite: false,
    })
    this.easuQuad = new FullScreenQuad(this.easuMat)
    this.rcasQuad = new FullScreenQuad(this.rcasMat)
  }

  setSizes(srcW: number, srcH: number, outW: number, outH: number) {
    this.easuMat.uniforms.srcSize.value.set(srcW, srcH)
    this.easuMat.uniforms.outSize.value.set(outW, outH)
    this.rcasMat.uniforms.outSize.value.set(outW, outH)
    const s = srcW / Math.max(1, outW)
    const sharpness = 0.2 + (1 - s) * 0.4
    this.rcasMat.uniforms.rcasCon.value = Math.pow(2, -sharpness)
    if (!this.rt || this.rt.width !== outW || this.rt.height !== outH) {
      this.rt?.dispose()
      this.rt = new THREE.WebGLRenderTarget(outW, outH, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      })
    }
  }

  setSize() {}

  render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ) {
    if (!this.rt) return
    this.easuMat.uniforms.tDiffuse.value = readBuffer.texture
    renderer.setRenderTarget(this.rt)
    this.easuQuad.render(renderer)
    this.rcasMat.uniforms.tDiffuse.value = this.rt.texture
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
    this.rcasQuad.render(renderer)
  }

  dispose() {
    this.rt?.dispose()
    this.easuMat.dispose()
    this.rcasMat.dispose()
    this.easuQuad.dispose()
    this.rcasQuad.dispose()
  }
}

export const RCAS_SHARPNESS = 0.2