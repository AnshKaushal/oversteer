import { expect, test } from "bun:test"
import * as THREE from "three"
import {
  REFLECTANCE,
  evenMaps,
  isBlank,
} from "../src/mainview/systems/leanMaterials"

const half = (h: number) => THREE.DataUtils.fromHalfFloat(h)

test("the reflection formula follows three's own table", async () => {
  const file = "../node_modules/three/src/nodes/functions/BSDF/DFGLUT.js"
  const src = await Bun.file(new URL(file, import.meta.url)).text()
  const table = [...src.matchAll(/0x([0-9a-f]{4})/g)].map((m) =>
    half(Number.parseInt(m[1], 16)),
  )
  expect(table).toHaveLength(512)
  let total = 0
  for (let j = 0; j < 16; j++)
    for (let i = 0; i < 16; i++) {
      const r = (i + 0.5) / 16
      const n = (j + 0.5) / 16
      const terms = [1, n, Math.exp(-4 * n), Math.exp(-12 * n)]
      for (const c of [0, 1]) {
        const v = REFLECTANCE.reduce(
          (sum, block, k) =>
            sum + terms[k] * block.reduce((a, p, e) => a + p[c] * r ** e, 0),
          0,
        )
        const off = Math.abs(v - table[(j * 16 + i) * 2 + c])
        expect(off).toBeLessThan(0.05)
        total += off
      }
    }
  expect(total / 512).toBeLessThan(0.006)
})

test("textured materials get both maps, plain ones none", () => {
  const map = new THREE.Texture()
  const colour = new THREE.MeshStandardMaterial({ map })
  const glow = new THREE.MeshStandardMaterial({ emissiveMap: map })
  const plain = new THREE.MeshStandardMaterial()
  const root = new THREE.Group()
  for (const m of [colour, glow, plain])
    root.add(new THREE.Mesh(new THREE.BufferGeometry(), m))
  evenMaps(root)
  expect(colour.map).toBe(map)
  expect(isBlank(colour.emissiveMap)).toBe(true)
  expect(isBlank(glow.map)).toBe(true)
  expect(glow.emissiveMap).toBe(map)
  expect(plain.map).toBeNull()
  expect(plain.emissiveMap).toBeNull()
})
