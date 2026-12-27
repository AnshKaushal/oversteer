/**
 * Runs `draw` with no render target or MRT bound, then puts both back.
 *
 * Background shader compiles keep their target and MRT on the renderer across
 * `await`s. Anything drawn meanwhile would otherwise inherit them.
 */
export function withNeutralTarget<T>(renderer: any, draw: () => T): T {
  const target = renderer.getRenderTarget()
  const mrt = renderer.getMRT?.() ?? null
  renderer.setRenderTarget(null)
  renderer.setMRT?.(null)
  try {
    return draw()
  } finally {
    renderer.setRenderTarget(target)
    renderer.setMRT?.(mrt)
  }
}

/**
 * Makes hidden and off-screen objects renderable, so a warm-up covers them
 * too. Lights are left alone: the set of lit lights is part of every shader.
 * Returns a function that undoes it.
 */
export function revealAll(root: any): () => void {
  const hidden: any[] = []
  const culled: any[] = []
  root.traverse((o: any) => {
    if (o.isLight) return
    if (!o.visible) {
      o.visible = true
      hidden.push(o)
    }
    if (o.frustumCulled) {
      o.frustumCulled = false
      culled.push(o)
    }
  })
  return () => {
    for (const o of hidden) o.visible = false
    for (const o of culled) o.frustumCulled = true
  }
}
