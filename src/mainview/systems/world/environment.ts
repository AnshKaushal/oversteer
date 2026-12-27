import { LIGHTNING_TINT } from "./constants"
import * as THREE from "three"
import { horizonFade, setSunBlur, setSunOpacity } from "../sunDisc"
import { type TimeOfDayPreset } from "../../constants/timeOfDay"
import { drawFraction, FOG_OFF_CULL } from "../settings"
import type { WorldManager } from "../WorldManager"

export function hazedSky(
  this: WorldManager,
  out: THREE.Color,
  preset: TimeOfDayPreset,
) {
  out.setHex(preset.skyColor)
  if (!this.fogEnabled) return out
  const haze = Math.min(1, Math.max(0, (this.fogIntensity - 0.5) / 1.7))
  return out.lerp(new THREE.Color(preset.fogColor), haze)
}

export function syncDome(this: WorldManager, flash = 0) {
  const scene = this.sceneRef
  const fog = scene?.fog
  if (!this.skyDome || !scene || !(fog instanceof THREE.Fog)) return
  const top = new THREE.Color()
  this.hazedSky(top, this.preset)
  const hor = fog.color.clone()
  if (flash > 0) top.lerp(LIGHTNING_TINT, flash * 0.55)
  this.skyDome.setColors(top, hor)
}

export function withinFog(this: WorldManager, d: number): boolean {
  const fog = this.sceneRef?.fog
  return (
    !this.fogEnabled ||
    !(fog instanceof THREE.Fog) ||
    d < this.cullDistance * 1.02
  )
}

export function applyStars(this: WorldManager) {
  const sp = this.starsPoints
  if (!sp) return
  const haze = this.fogEnabled
    ? Math.min(1, Math.max(0, (this.fogIntensity - 0.5) / 1.7))
    : 0
  const a = this.preset.starAlpha * (1 - haze)
  sp.visible = a > 0
  const smat = sp.material as THREE.PointsMaterial
  smat.opacity = a
}

export function applyFogRange(this: WorldManager) {
  const fog = this.sceneRef?.fog
  if (!(fog instanceof THREE.Fog)) return
  const preset = this.preset
  if (this.sceneRef?.background instanceof THREE.Color)
    this.hazedSky(this.sceneRef.background, preset)
  this.cloudLastCarS = -999999
  this.applyStars()
  if (this.sunVisual) {
    const haze = this.fogEnabled
      ? Math.min(1, Math.max(0, (this.fogIntensity - 0.5) / 1.7))
      : 0
    setSunOpacity(
      this.sunVisual,
      1 - 0.6 * haze * haze,
      horizonFade(this.sunOffset),
    )
    setSunBlur(this.sunVisual, haze)
  }
  const far = this.fogEnabled ? preset.fogFar / this.fogIntensity : FOG_OFF_CULL
  fog.far = far
  if (!this.fogEnabled) {
    fog.color.setHex(preset.skyColor)
    fog.near = far * 0.97
  } else {
    fog.color.setHex(preset.fogColor)
    fog.near = Math.min(preset.fogNear / this.fogIntensity, far * 0.6)
  }
  this.cullDistance = far * drawFraction(this.drawDistance)
  this.syncDome()
}
