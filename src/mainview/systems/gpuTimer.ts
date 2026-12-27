import type { WebGPURenderer } from "three/webgpu"

const SAMPLE_MS = 250

/**
 * GPU time per frame from WebGPU timestamp queries. Reports null where the
 * device has none, and only measures while something is reading the value.
 */
export class GpuTimer {
  private readonly backend: any
  private readonly supported: boolean
  private last: number | null = null
  private sampledAt = 0
  private pending = false

  constructor(private readonly renderer: WebGPURenderer) {
    this.backend = renderer.backend
    // Only true if the renderer asked for timestamps and the GPU offers them.
    this.supported = this.backend.trackTimestamp === true
    this.backend.trackTimestamp = false
  }

  get ms(): number | null {
    return this.last
  }

  update(wanted: boolean, now: number) {
    if (!this.supported) return
    this.backend.trackTimestamp = wanted || this.pending
    if (!wanted) {
      this.last = null
      return
    }
    if (this.pending || now - this.sampledAt < SAMPLE_MS) return
    this.sampledAt = now
    this.pending = true
    this.renderer
      .resolveTimestampsAsync("render")
      .then((ms) => {
        if (typeof ms === "number" && ms > 0) this.last = ms
      })
      .catch(() => {})
      .finally(() => (this.pending = false))
  }
}
