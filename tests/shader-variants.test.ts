import { expect, test } from "bun:test"
import * as THREE from "three"
import { ShaderVariants } from "../src/mainview/systems/shaderVariants"

/** Just enough of three's renderer to see which objects reach the GPU. */
function fakeRenderer() {
  class RenderObject {
    material: any
    getMaterialCacheKey() {
      return this.material.type
    }
    getGeometryCacheKey() {
      return ""
    }
  }
  const drawn: string[] = []
  class Renderer {
    _objects = { _renderObjects: new Set([new RenderObject()]) }
    _currentRenderContext = { id: 1 }
    _nodes = {}
    uploads: unknown[] = []
    initTexture(t: unknown) {
      this.uploads.push(t)
    }
    renderObject(object: any) {
      drawn.push(object.name)
    }
  }
  const renderer = new Renderer() as any
  const scene = new THREE.Scene()
  const draw = (o: THREE.Mesh) =>
    renderer.renderObject(o, scene, null, o.geometry, o.material)
  return { renderer, scene, draw, drawn }
}

const box = new THREE.BoxGeometry()
const mesh = (name: string, material: THREE.Material = new THREE.MeshBasicMaterial()) => {
  const m = new THREE.Mesh(box, material)
  m.name = name
  return m
}

test("draws one object per shader, and everything again afterwards", () => {
  const { renderer, draw, drawn } = fakeRenderer()
  const end = new ShaderVariants(renderer).begin()
  draw(mesh("a"))
  draw(mesh("b"))
  draw(mesh("lambert", new THREE.MeshLambertMaterial()))
  end()
  draw(mesh("c"))
  expect(drawn).toEqual(["a", "lambert", "c"])
})

test("uploads the textures of skipped objects once", () => {
  const { renderer, draw } = fakeRenderer()
  const map = new THREE.Texture()
  const end = new ShaderVariants(renderer).begin()
  for (const n of ["a", "b", "c"]) draw(mesh(n, new THREE.MeshBasicMaterial({ map })))
  end()
  expect(renderer.uploads).toEqual([map])
})

test("never skips a full-screen quad: drawing it draws the scene", () => {
  const { renderer, draw, drawn } = fakeRenderer()
  const variants = new ShaderVariants(renderer)
  const quad = Object.assign(mesh("quad"), { isQuadMesh: true })
  for (let i = 0; i < 2; i++) {
    const end = variants.begin()
    draw(quad)
    end()
  }
  expect(drawn).toEqual(["quad", "quad"])
})

test("every warm-up draws one lit object, which draws the shadow map", () => {
  const { renderer, draw, drawn } = fakeRenderer()
  const variants = new ShaderVariants(renderer)
  const road = mesh("road", new THREE.MeshStandardMaterial())
  road.receiveShadow = true
  for (let i = 0; i < 2; i++) {
    const end = variants.begin()
    draw(road)
    draw(road)
    end()
  }
  expect(drawn).toEqual(["road", "road"])
})
