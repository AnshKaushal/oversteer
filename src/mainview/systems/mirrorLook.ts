import * as THREE from "three"
import { PlainLightsNode } from "./plainLights"

type N = any
export type DrawObject = (...args: any[]) => void

/** Radius over distance; 0.01 is about 15 pixels on a 1440p screen. */
const SPECK = 0.01
const _at = new THREE.Vector3()
const _eye = new THREE.Vector3()

function isSpeck(object: N, geometry: N, camera: N): boolean {
  if (!object.isMesh || object.isInstancedMesh) return false
  if (!geometry.boundingSphere) geometry.computeBoundingSphere()
  const { center, radius } = geometry.boundingSphere
  _at.copy(center).applyMatrix4(object.matrixWorld)
  _eye.setFromMatrixPosition(camera.matrixWorld)
  const size = radius * object.matrixWorld.getMaxScaleOnAxis()
  return size < SPECK * _at.distanceTo(_eye)
}

/**
 * Cheap stand-in materials for the puddle mirror. Drawing the real ones there
 * needs a second copy of every shader in the game, about half of a first
 * launch, for a small rippled reflection.
 */
export class MirrorLook {
  private readonly plain = new Map<THREE.Material, THREE.MeshLambertMaterial>()
  private readonly lights = new PlainLightsNode() as N

  /**
   * Wraps the renderer's per-object draw so lit materials are swapped.
   * `skipSmall` leaves out what would be a speck in a rippled puddle.
   */
  wrap(draw: DrawObject, skipSmall = false): DrawObject {
    let followed = false
    return (object, scene, camera, geometry, material, group, lights, ...rest) => {
      if (skipSmall && isSpeck(object, geometry, camera)) return
      if (!material.isMeshStandardMaterial && !material.isMeshLambertMaterial)
        return draw(object, scene, camera, geometry, material, group, lights, ...rest)
      if (!followed) {
        this.lights.follow(lights.getLights(), scene)
        followed = true
      }
      const plain = this.plainFor(material)
      draw(object, scene, camera, geometry, plain, group, this.lights, ...rest)
    }
  }

  private plainFor(src: THREE.MeshStandardMaterial): THREE.MeshLambertMaterial {
    let m = this.plain.get(src)
    if (!m) {
      const made = new THREE.MeshLambertMaterial()
      m = made
      // Lamps glow by node, not by plain emissive colour.
      ;(m as N).emissiveNode = (src as N).emissiveNode ?? null
      m.userData = src.userData
      this.plain.set(src, m)
      const gone = () => {
        src.removeEventListener("dispose", gone)
        this.plain.delete(src)
        made.dispose()
      }
      src.addEventListener("dispose", gone)
    }
    if (
      m.map !== src.map ||
      m.emissiveMap !== src.emissiveMap ||
      m.vertexColors !== src.vertexColors ||
      m.flatShading !== src.flatShading
    ) {
      m.map = src.map
      m.emissiveMap = src.emissiveMap
      m.vertexColors = src.vertexColors
      m.flatShading = src.flatShading
      m.needsUpdate = true
    }
    m.color.copy(src.color)
    m.emissive.copy(src.emissive)
    m.emissiveIntensity = src.emissiveIntensity
    m.alphaTest = src.alphaTest
    m.opacity = src.opacity
    m.transparent = src.transparent
    m.depthWrite = src.depthWrite
    m.side = src.side
    m.fog = src.fog
    return m
  }

  dispose() {
    for (const m of this.plain.values()) m.dispose()
    this.plain.clear()
  }
}
