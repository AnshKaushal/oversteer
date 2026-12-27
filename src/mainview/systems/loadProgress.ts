const subs = new Set<(p: number) => void>()

/** How far the current load has got, 0..1. Compiling shaders is most of it. */
export function reportLoad(p: number) {
  subs.forEach((f) => f(p))
}

export function onLoadProgress(f: (p: number) => void): () => void {
  subs.add(f)
  return () => subs.delete(f)
}
