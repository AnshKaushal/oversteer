/** For code that reads `window` on import. Elsewhere, no `window` means headless. */
;(globalThis as any).window ??= {
  addEventListener() {},
  removeEventListener() {},
}
export {}
