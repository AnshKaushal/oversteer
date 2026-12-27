/**
 * Just enough browser for game code that paints canvas textures or reads
 * `window` on import. Import it before anything from `src/`.
 */
const gradient = { addColorStop() {} }

/** A 2D context where every method exists and does nothing. */
export const fakeContext = (): any =>
  new Proxy({} as Record<string, unknown>, {
    get(target, key: string) {
      if (key in target) return target[key]
      if (/Gradient$/.test(key)) return () => gradient
      if (key === "measureText") return () => ({ width: 0 })
      if (/ImageData$/.test(key) && key !== "putImageData")
        return (...a: number[]) => {
          const [w, h] = a.slice(-2)
          return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }
        }
      return () => {}
    },
  })

const g = globalThis as any
g.document = {
  createElement: () => {
    const ctx = fakeContext()
    return { width: 0, height: 0, style: {}, getContext: () => ctx }
  },
  addEventListener() {},
  removeEventListener() {},
}

/** three reports download progress with it, even when nobody listens. */
g.ProgressEvent ??= class {
  constructor(
    public type: string,
    init?: object,
  ) {
    Object.assign(this, init)
  }
}
