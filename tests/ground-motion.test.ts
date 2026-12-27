import { expect, test } from "bun:test"
import * as THREE from "three"
import { velocity } from "three/tsl"
import { markSpins, markStandsStill } from "../src/mainview/systems/motionBlur"
import { StreetLights } from "../src/mainview/systems/StreetLights"

/** How far three thinks an object moved when it steps 8 m between frames. */
function reportedStep(object: THREE.Object3D): number {
  const node = velocity as any
  const camera = new THREE.PerspectiveCamera()
  object.updateMatrixWorld()
  node.update({ frameId: 1, camera, object })
  node.updateAfter({ object })
  object.position.z = 8
  object.updateMatrixWorld()
  node.update({ frameId: 2, camera, object })
  const before = node.previousModelWorldMatrix.value.elements[14]
  return object.matrixWorld.elements[14] - before
}

test("ground that follows the player does not count as moving", () => {
  expect(reportedStep(new THREE.Object3D())).toBe(8)
  const ground = new THREE.Object3D()
  markStandsStill(ground)
  expect(reportedStep(ground)).toBe(0)
})

test("street lights keep their slot when the player passes one", () => {
  const lights = new StreetLights(new THREE.Group(), () => 0) as any
  const make = () =>
    new THREE.InstancedMesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial(),
      64,
    )
  lights.poles = make()
  lights.heads = make()
  lights.pools = make()
  lights.enabled = true
  const at = (s: number) => {
    lights.update(s, new THREE.Vector3(0, 0, -s))
    const z: number[] = []
    for (let i = 0; i < lights.pools.count; i++)
      z.push(lights.pools.instanceMatrix.array[i * 16 + 14])
    return z
  }
  const before = at(5010)
  const after = at(5060)
  expect(after.length).toBe(before.length)
  // Only the lamp that fell behind moves, to the far end.
  expect(after.filter((z, i) => z !== before[i])).toHaveLength(1)
})

test("a fast wheel blurs along the rim, not across the wheel", () => {
  const node = velocity as any
  const camera = new THREE.PerspectiveCamera()
  const pivot = new THREE.Group()
  pivot.rotation.order = "YXZ"
  pivot.position.set(1, 0.3, 5)
  const tyre = new THREE.Mesh()
  tyre.position.set(0.1, 0, 0)
  pivot.add(tyre)
  markSpins(pivot)
  const turnSeen = (turn: number, frameId: number) => {
    pivot.updateMatrixWorld()
    node.update({ frameId, camera, object: tyre })
    node.updateAfter({ object: tyre })
    pivot.rotation.x += turn
    pivot.position.z -= 0.9
    pivot.updateMatrixWorld()
    node.update({ frameId: frameId + 1, camera, object: tyre })
    const last = node.previousModelWorldMatrix.value as THREE.Matrix4
    // The car's own movement has to survive.
    expect(last.elements[14] - tyre.matrixWorld.elements[14]).toBeCloseTo(0.9)
    const a = new THREE.Quaternion().setFromRotationMatrix(last)
    const b = new THREE.Quaternion().setFromRotationMatrix(tyre.matrixWorld)
    return a.angleTo(b)
  }
  expect(turnSeen(-0.2, 10)).toBeCloseTo(0.2)
  expect(turnSeen(-2.8, 20)).toBeCloseTo(0.45)
})
