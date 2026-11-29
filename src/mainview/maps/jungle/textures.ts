import * as THREE from "three"

function canvas(w: number, h: number) {
  const c = document.createElement("canvas")
  c.width = w
  c.height = h
  return { c, g: c.getContext("2d")! }
}

function finish(c: HTMLCanvasElement, repeat = true) {
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 8
  return t
}

function speckle(
  g: CanvasRenderingContext2D,
  w: number,
  h: number,
  base: [number, number, number],
  spread: number,
  n: number,
) {
  g.fillStyle = `rgb(${base[0]},${base[1]},${base[2]})`
  g.fillRect(0, 0, w, h)
  for (let i = 0; i < n; i++) {
    const d = (Math.random() - 0.5) * spread
    g.fillStyle = `rgb(${base[0] + d},${base[1] + d},${base[2] + d})`
    g.fillRect(
      Math.random() * w,
      Math.random() * h,
      1 + Math.random() * 2,
      1 + Math.random() * 2,
    )
  }
}

export function asphaltTexture() {
  const { c, g } = canvas(256, 512)
  speckle(g, 256, 512, [62, 64, 68], 26, 7000)
  g.fillStyle = "rgba(15,15,18,0.16)"
  g.fillRect(256 * 0.27, 0, 256 * 0.12, 512)
  g.fillRect(256 * 0.61, 0, 256 * 0.12, 512)
  g.fillStyle = "rgba(238,238,236,0.92)"
  g.fillRect(256 * 0.045, 0, 256 * 0.016, 512)
  g.fillRect(256 * 0.939, 0, 256 * 0.016, 512)
  g.fillStyle = "rgba(236,190,40,0.95)"
  for (const y of [0, 256]) g.fillRect(256 * 0.488, y, 256 * 0.024, 128)
  return finish(c, false)
}

export function dirtTexture() {
  const { c, g } = canvas(256, 256)
  speckle(g, 256, 256, [124, 94, 62], 38, 6000)
  g.fillStyle = "rgba(60,40,24,0.28)"
  g.fillRect(256 * 0.22, 0, 256 * 0.14, 256)
  g.fillRect(256 * 0.64, 0, 256 * 0.14, 256)
  g.fillStyle = "rgba(150,130,90,0.22)"
  g.fillRect(256 * 0.42, 0, 256 * 0.16, 256)
  return finish(c, false)
}

export function detailTexture() {
  const { c, g } = canvas(256, 256)
  g.fillStyle = "rgb(214,214,214)"
  g.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 9000; i++) {
    const d = Math.floor(Math.random() * 60)
    g.fillStyle = `rgba(${200 + d},${200 + d},${200 + d},0.55)`
    g.fillRect(
      Math.random() * 256,
      Math.random() * 256,
      1 + Math.random() * 3,
      1 + Math.random() * 3,
    )
  }
  const t = finish(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}
