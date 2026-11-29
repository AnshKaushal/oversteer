import type { FrameStats } from "./FrameStats"

export interface PerfData {
  fps: number
  frameMs: number
  low1: number
  calls: number
  tris: number
  objects: number
  meshes: number
  instanced: number
  shadowCasters: number
  lights: number
  logicMs: number
  submitMs: number
  gpuMs: number | null
  heaviest: { label: string; tris: number }[]
  flags: string
}

const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(0)}k` : String(n))

const CSS = `
#perf-hud{position:fixed;top:12px;right:12px;width:300px;z-index:9999;display:none;padding:12px 14px;
background:rgba(8,10,15,.72);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);
border:1px solid rgba(255,255,255,.14);color:#ececea;font:500 13px "Barlow Condensed","Arial Narrow",sans-serif;
font-variant-numeric:tabular-nums;pointer-events:none}
#perf-hud .hh{display:flex;justify-content:space-between;align-items:flex-end;margin-bottom:8px}
#perf-hud .fps{font:800 italic 44px/.9 "Barlow Condensed",system-ui,sans-serif}
#perf-hud .fu{font-size:11px;color:#8a8f97;margin-left:6px;letter-spacing:.12em}
#perf-hud .ft{text-align:right;display:flex;flex-direction:column;gap:2px}
#perf-hud .ft span{color:#8a8f97}
#perf-hud canvas{display:block;width:100%;height:44px;background:rgba(255,255,255,.05);margin-bottom:8px}
#perf-hud .hr{display:flex;justify-content:space-between;gap:12px;padding:4px 0;border-top:1px solid rgba(255,255,255,.08)}
#perf-hud .hr span{color:#8a8f97}#perf-hud .hr b{font-weight:500}#perf-hud .hr i{font-style:normal;color:#8a8f97}
#perf-hud .hs{margin-top:8px;padding-top:8px;border-top:1px solid rgba(255,255,255,.08);color:#51a7d5;text-transform:uppercase;letter-spacing:.12em;font-size:11px}
#perf-hud .hb{display:grid;grid-template-columns:52px 1fr 52px;gap:8px;align-items:center;padding:4px 0}
#perf-hud .hb span{color:#8a8f97}#perf-hud .hb u{height:4px;background:rgba(255,255,255,.14)}
#perf-hud .hb u i{display:block;height:100%;background:#51a7d5}#perf-hud .hb b{font-weight:500;text-align:right}
#perf-hud .fl{margin-bottom:8px;color:#e5a50a}
#perf-hud .more{display:none}#perf-hud.detail .more{display:block}
#perf-hud .tg{margin-top:8px;color:#51a7d5;font-size:11px}
`

export interface PerfPanel {
  el: HTMLElement
  canvas: HTMLCanvasElement
  show(on: boolean): void
  set(d: PerfData): void
  toggleDetail(): void
}

export function createPerfPanel(): PerfPanel {
  const old = document.getElementById("perf-hud")
  if (old) old.remove()
  if (!document.getElementById("perf-hud-css")) {
    const st = document.createElement("style")
    st.id = "perf-hud-css"
    st.textContent = CSS
    document.head.appendChild(st)
  }
  const el = document.createElement("aside")
  el.id = "perf-hud"
  el.setAttribute("aria-label", "Performance HUD")
  el.innerHTML =
    `<div class="fl" data-k="flags"></div>` +
    `<div class="hh"><div><span class="fps" data-k="fps"></span><span class="fu">FPS</span></div>` +
    `<div class="ft"><b data-k="ms"></b><span data-k="low"></span></div></div>` +
    `<canvas width="280" height="44"></canvas>` +
    `<div class="hr"><span>Draw calls</span><b data-k="calls"></b></div>` +
    `<div class="hr"><span>Triangles</span><b data-k="tris"></b></div>` +
    `<div class="hr"><span>Objects</span><b data-k="objs"></b></div>` +
    `<div class="more">` +
    `<div class="hr"><span>Meshes</span><b data-k="meshes"></b></div>` +
    `<div class="hr"><span>Shadow casters</span><b data-k="sh"></b></div>` +
    `<div class="hr"><span>Lights</span><b data-k="lights"></b></div>` +
    `<div class="hs">CPU / GPU, max</div>` +
    `<div class="hb"><span>Logic</span><u><i data-k="lbar"></i></u><b data-k="logic"></b></div>` +
    `<div class="hb"><span>Submit</span><u><i data-k="sbar"></i></u><b data-k="submit"></b></div>` +
    `<div class="hr" data-k="gpurow"><span>GPU</span><b data-k="gpu"></b></div>` +
    `<div class="hs">Heaviest</div><div data-k="heavy"></div>` +
    `</div>` +
    `<div class="tg">F6 detail</div>`
  document.body.appendChild(el)
  const q = (key: string) => el.querySelector<HTMLElement>(`[data-k="${key}"]`)!
  const canvas = el.querySelector("canvas")!
  const els = {
    flags: q("flags"),
    fps: q("fps"),
    ms: q("ms"),
    low: q("low"),
    calls: q("calls"),
    tris: q("tris"),
    objs: q("objs"),
    meshes: q("meshes"),
    sh: q("sh"),
    lights: q("lights"),
    lbar: q("lbar"),
    sbar: q("sbar"),
    logic: q("logic"),
    submit: q("submit"),
    gpurow: q("gpurow"),
    gpu: q("gpu"),
    heavy: q("heavy"),
  }
  return {
    el,
    canvas,
    show: (on) => {
      el.style.display = on ? "block" : "none"
    },
    toggleDetail: () => el.classList.toggle("detail"),
    set: (d) => {
      els.flags.textContent = d.flags
      els.flags.style.display = d.flags ? "block" : "none"
      els.fps.textContent = d.fps.toFixed(0)
      els.fps.style.color =
        d.fps >= 55 ? "#3ddc84" : d.fps >= 30 ? "#e5a50a" : "#ff5a5a"
      els.ms.textContent = `${d.frameMs.toFixed(1)} ms`
      els.low.textContent = `1% low ${d.low1.toFixed(0)}`
      els.calls.textContent = String(d.calls)
      els.tris.textContent = k(d.tris)
      els.objs.textContent = d.objects.toLocaleString()
      els.meshes.innerHTML = `${d.meshes.toLocaleString()} <i>${d.instanced} inst.</i>`
      els.sh.textContent = String(d.shadowCasters)
      els.lights.textContent = String(d.lights)
      els.logic.textContent = `${d.logicMs.toFixed(1)} ms`
      els.submit.textContent = `${d.submitMs.toFixed(1)} ms`
      els.lbar.style.width = `${Math.min(100, (d.logicMs / 16.6) * 100)}%`
      els.sbar.style.width = `${Math.min(100, (d.submitMs / 16.6) * 100)}%`
      els.gpurow.style.display = d.gpuMs === null ? "none" : "flex"
      if (d.gpuMs !== null) els.gpu.textContent = `${d.gpuMs.toFixed(1)} ms`
      els.heavy.innerHTML = d.heaviest
        .map(
          (h) =>
            `<div class="hr"><span>${h.label.replace(/</g, "&lt;")}</span><b>${k(h.tris)}</b></div>`,
        )
        .join("")
    },
  }
}

export function drawFrameGraph(canvas: HTMLCanvasElement, stats: FrameStats) {
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  const w = canvas.width
  const h = canvas.height
  const maxMs = 33.3
  ctx.clearRect(0, 0, w, h)
  const n = stats.history.length
  const bw = w / n
  for (let i = 0; i < n; i++) {
    const ms = stats.history[i]
    const bh = Math.min(1, ms / maxMs) * h
    ctx.fillStyle = ms > 33.3 ? "#ff5a5a" : ms > 18 ? "#e5a50a" : "#3ddc84"
    ctx.fillRect(i * bw + 0.4, h - bh, Math.max(1, bw - 0.8), bh)
  }
  const y = h - (16.6 / maxMs) * h
  ctx.strokeStyle = "rgba(255,255,255,.45)"
  ctx.setLineDash([3, 3])
  ctx.beginPath()
  ctx.moveTo(0, y)
  ctx.lineTo(w, y)
  ctx.stroke()
  ctx.setLineDash([])
}
