import type { CarSpec } from "../../data/schema"
import {
  createDefaultEngineAudioSpec,
  evenAngles,
  layoutCylinders,
  type EngineAudioSpec,
} from "./types"

type SpecTweak = (s: EngineAudioSpec, car: CarSpec) => void

const CAR_TWEAKS: Record<string, SpecTweak> = {
  "bmw-m3": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(8),
      [0, 1, 1, 0, 1, 0, 0, 1],
      [0.54, 0.58, 0.53, 0.59, 0.55, 0.56, 0.6, 0.54],
    )
    s.boreStroke = 1.22
    s.compression = 12.0
    s.inertia = 0.14
    s.breath = 1.25
    s.evo = 120
    s.evc = 382
    s.ivo = 338
    s.ivc = 602
    s.headerDia = 0.044
    s.exhaust = [
      { len: 0.95, dia: 0.062, lossHz: 11000, gain: 0.985 },
      { len: 0.45, dia: 0.12, lossHz: 4200, gain: 0.95 },
      { len: 0.45, dia: 0.06, lossHz: 10500, gain: 0.985 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.42
    s.steep = 1.2
    s.crackle = 0.35
    s.runnerLen = 0.22
    s.plenum = 4.5
    s.inLevel = 0.44
    s.startBypass = 0.45
    s.startOpen = 0.6
  },

  "audi-r8": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(10),
      [0, 1],
      [0.48, 0.49, 0.47, 0.5, 0.48, 0.49, 0.48, 0.5, 0.47, 0.49],
    )
    s.boreStroke = 84.5 / 92.8
    s.compression = 12.7
    s.inertia = 0.13
    s.breath = 1.3
    s.evo = 118
    s.evc = 384
    s.ivo = 336
    s.ivc = 604
    s.headerDia = 0.044
    s.exhaust = [
      { len: 0.65, dia: 0.068, lossHz: 13500, gain: 0.99 },
      { len: 0.32, dia: 0.11, lossHz: 6000, gain: 0.96 },
      { len: 0.3, dia: 0.068, lossHz: 13500, gain: 0.99 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.35
    s.steep = 1.3
    s.crackle = 0.55
    s.runnerLen = 0.21
    s.plenum = 5.2
    s.inLevel = 0.42
    s.startOpen = 0.8
    s.startBypass = 0.55
  },

  "audi-rs7": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(8),
      [0, 1, 1, 0, 1, 0, 0, 1],
      [0.48, 0.52, 0.47, 0.54, 0.49, 0.51, 0.55, 0.48],
    )
    s.compression = 10.1
    s.inertia = 0.22
    s.blown = "turbo"
    s.boostBar = 1.0
    s.spool = 0.85
    s.whistle = 0.75
    s.bov = "blow-off"
    s.exhaust = [
      { len: 1.15, dia: 0.066, lossHz: 8500, gain: 0.975 },
      { len: 0.45, dia: 0.135, lossHz: 3200, gain: 0.94 },
      { len: 0.6, dia: 0.064, lossHz: 8000, gain: 0.975 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.35
    s.steep = 0.95
    s.crackle = 0.52
    s.startBypass = 0.4
  },

  "porsche-911-turbo-s": (s) => {
    // Flat-6 boxer with subtle unequal header lengths for classic Porsche character
    s.cyl = layoutCylinders(
      evenAngles(6),
      [0, 1, 0, 1, 0, 1],
      [0.42, 0.47, 0.44, 0.49, 0.43, 0.48],
    )
    s.boreStroke = 1.33
    s.compression = 9.8
    s.inertia = 0.13
    s.breath = 1.2
    s.blown = "turbo"
    s.boostBar = 1.05
    s.spool = 0.7
    s.whistle = 0.85
    s.bov = "blow-off"
    s.exhaust = [
      { len: 0.55, dia: 0.064, lossHz: 10000, gain: 0.98 },
      { len: 0.35, dia: 0.115, lossHz: 4200, gain: 0.95 },
      { len: 0.3, dia: 0.062, lossHz: 9500, gain: 0.98 },
    ]
    s.steep = 1.05
    s.crackle = 0.4
    s.runnerLen = 0.24
    s.plenum = 4.0
    s.inLevel = 0.32
    s.mechLevel = 0.22
  },

  "g-wagon": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(8),
      [0, 1, 1, 0, 1, 0, 0, 1],
      [0.5, 0.56, 0.48, 0.58, 0.51, 0.53, 0.59, 0.52],
    )
    s.compression = 9.5
    s.inertia = 0.32
    s.blown = "turbo"
    s.boostBar = 0.95
    s.spool = 0.95
    s.whistle = 0.55
    s.bov = "blow-off"
    s.exhaust = [
      { len: 0.95, dia: 0.068, lossHz: 7500, gain: 0.97 },
      { len: 0.45, dia: 0.14, lossHz: 2600, gain: 0.93 },
      { len: 0.5, dia: 0.066, lossHz: 7000, gain: 0.97 },
    ]
    s.deep = 1.25
    s.steep = 0.95
    s.crackle = 0.38
    s.startBypass = 0.5
  },

  "lambo-urus": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(8),
      [0, 1, 1, 0, 1, 0, 0, 1],
      [0.48, 0.53, 0.47, 0.54, 0.49, 0.51, 0.55, 0.49],
    )
    s.compression = 9.7
    s.inertia = 0.24
    s.blown = "turbo"
    s.boostBar = 1.0
    s.spool = 0.8
    s.whistle = 0.7
    s.bov = "blow-off"
    s.exhaust = [
      { len: 1.0, dia: 0.068, lossHz: 9200, gain: 0.98 },
      { len: 0.42, dia: 0.13, lossHz: 3600, gain: 0.94 },
      { len: 0.5, dia: 0.065, lossHz: 8800, gain: 0.98 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.3
    s.steep = 1.05
    s.crackle = 0.58
    s.startBypass = 0.45
  },

  "lambo-aventador": (s) => {
    s.cyl = layoutCylinders(evenAngles(12), [0, 1], [0.4])
    s.boreStroke = 95.0 / 76.4
    s.compression = 11.8
    s.inertia = 0.18
    s.breath = 1.5
    s.ivo = 352
    s.friction = 0.72
    s.burnDur = 56
    s.headerDia = 0.045
    s.exhaust = [
      { len: 0.66, dia: 0.07, lossHz: 14000, gain: 0.99 },
      { len: 0.24, dia: 0.076, lossHz: 14000, gain: 0.99 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.45
    s.steep = 1.3
    s.topRasp = 0.45
    s.deep = 1.3
    s.bare = 0.65
    s.crackle = 0.72
    s.runnerLen = 0.25
    s.plenum = 6
    s.inLevel = 0.38
    s.startOpen = 1
    s.startFast = 350
    s.startFlare = 1.4
    s.startBypass = 0.55
    s.startLoud = 1.7
  },

  "dodge-challenger-hellcat": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(8),
      [0, 1, 1, 0, 1, 0, 0, 1],
      [0.62, 0.78, 0.55, 0.85, 0.7, 0.6, 0.9, 0.66],
    )
    s.boreStroke = 1.12
    s.compression = 9.5
    s.inertia = 0.36
    s.evo = 118
    s.evc = 384
    s.ivo = 338
    s.ivc = 598
    s.burnVar = 0.05
    s.headerDia = 0.046
    s.blown = "roots"
    s.boostBar = 0.8
    s.whistle = 1.15
    s.exhaust = [
      { len: 1.3, dia: 0.07, lossHz: 8000, gain: 0.97 },
      { len: 0.9, dia: 0.068, lossHz: 7000, gain: 0.97 },
      { len: 0.5, dia: 0.15, lossHz: 2600, gain: 0.93 },
      { len: 0.75, dia: 0.066, lossHz: 7000, gain: 0.97 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.45
    s.crackle = 0.35
    s.steep = 0.95
    s.inLevel = 0.35
    s.startBypass = 1
    s.bypassRev = 0.4
    s.bypassHold = 1.6
    s.bypassClose = 1.5
  },

  "f1-car": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(6),
      [0, 1],
      [0.36, 0.37, 0.36, 0.37, 0.36, 0.37],
    )
    s.boreStroke = 1.55
    s.compression = 13.0
    s.rodRatio = 2.5
    s.inertia = 0.036
    s.breath = 1.4
    s.evo = 112
    s.evc = 396
    s.ivo = 324
    s.ivc = 612
    s.burnVar = 0.04
    s.burnDur = 60
    s.friction = 1.6
    s.headerDia = 0.048
    s.blown = "turbo"
    s.boostBar = 1.2
    s.spool = 0.45
    s.whistle = 0.75
    s.bov = "none"
    s.exhaust = [
      { len: 0.24, dia: 0.072, lossHz: 18000, gain: 0.99 },
      { len: 0.18, dia: 0.076, lossHz: 18000, gain: 0.99 },
    ]
    s.steep = 1.35
    s.exNoise = 0.85
    s.crackle = 0.45
    s.runnerLen = 0.13
    s.plenum = 7
    s.ductLen = 0.25
    s.inLevel = 0.4
    s.mechLevel = 0.14
    s.gearWhine = 0.9
    s.block = [1400, 2900, 5200]
    s.startLoud = 4.2
    s.caseLevel = 0.25
  },

  "jaguar-f-type": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(8),
      [0, 1, 1, 0, 1, 0, 0, 1],
      [0.54, 0.64, 0.52, 0.66, 0.56, 0.55, 0.68, 0.57],
    )
    s.compression = 9.5
    s.inertia = 0.22
    s.blown = "roots"
    s.boostBar = 0.65
    s.whistle = 0.55
    s.exhaust = [
      { len: 1.05, dia: 0.064, lossHz: 10500, gain: 0.98 },
      { len: 0.4, dia: 0.125, lossHz: 4200, gain: 0.95 },
      { len: 0.5, dia: 0.062, lossHz: 10000, gain: 0.98 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.4
    s.steep = 1.15
    s.crackle = 0.78
    s.startBypass = 0.8
    s.startOpen = 0.7
  },

  "ferrari-f12": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(12),
      [0, 1],
      [
        0.575, 0.58, 0.586, 0.572, 0.588, 0.581, 0.577, 0.585, 0.583, 0.574,
        0.59, 0.579,
      ],
    )
    s.boreStroke = 1.2
    s.compression = 12.5
    s.inertia = 0.2
    s.breath = 1.2
    s.evo = 124
    s.evc = 378
    s.ivo = 344
    s.ivc = 596
    s.headerDia = 0.042
    s.exhaust = [
      { len: 1.0, dia: 0.066, lossHz: 11500, gain: 0.985 },
      { len: 0.36, dia: 0.125, lossHz: 5000, gain: 0.95 },
      { len: 0.48, dia: 0.06, lossHz: 11500, gain: 0.985 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.35
    s.steep = 1.18
    s.crackle = 0.42
    s.inLevel = 0.45
    s.startFast = 350
    s.startFlare = 1.3
    s.startBypass = 0.35
  },

  "ford-mustang-69": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(8),
      [0, 1, 1, 0, 1, 0, 0, 1],
      [0.68, 0.84, 0.6, 0.9, 0.74, 0.65, 0.94, 0.7],
    )
    s.boreStroke = 1.08
    s.compression = 10.6
    s.inertia = 0.42
    s.evo = 114
    s.evc = 388
    s.ivo = 334
    s.ivc = 602
    s.burnVar = 0.075
    s.headerDia = 0.048
    s.exhaust = [
      { len: 1.4, dia: 0.068, lossHz: 7500, gain: 0.975 },
      { len: 0.55, dia: 0.14, lossHz: 2500, gain: 0.935 },
      { len: 0.8, dia: 0.064, lossHz: 6800, gain: 0.97 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.25
    s.steep = 1.05
    s.deep = 1.3
    s.crackle = 0.25
    s.startBypass = 0.85
    s.startFlare = 1.6
  },

  "mercedes-w124": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(12),
      [0, 1],
      [0.62, 0.64, 0.61, 0.63, 0.62, 0.64, 0.61, 0.63, 0.62, 0.64, 0.61, 0.63],
    )
    s.compression = 10.0
    s.inertia = 0.34
    s.exhaust = [
      { len: 1.4, dia: 0.06, lossHz: 6500, gain: 0.965 },
      { len: 0.6, dia: 0.14, lossHz: 2200, gain: 0.92 },
      { len: 0.7, dia: 0.056, lossHz: 6000, gain: 0.965 },
    ]
    s.steep = 0.75
    s.crackle = 0.05
    s.inLevel = 0.25
    s.mechLevel = 0.15
  },

  "bugatti-chiron-pur-sport": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(16),
      [0, 1],
      [
        0.52, 0.54, 0.51, 0.53, 0.55, 0.52, 0.54, 0.51, 0.53, 0.55, 0.52, 0.54,
        0.51, 0.53, 0.55, 0.52,
      ],
    )
    s.compression = 9.0
    s.inertia = 0.28
    s.breath = 1.3
    s.blown = "turbo"
    s.boostBar = 1.15
    s.spool = 0.85
    s.whistle = 0.95
    s.bov = "blow-off"
    s.exhaust = [
      { len: 0.85, dia: 0.078, lossHz: 9500, gain: 0.98 },
      { len: 0.4, dia: 0.15, lossHz: 3800, gain: 0.945 },
      { len: 0.45, dia: 0.075, lossHz: 9000, gain: 0.98 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.35
    s.deep = 1.35
    s.steep = 1.0
    s.crackle = 0.35
    s.plenum = 7.5
  },

  "mitsubishi-lancer-evo-x": (s) => {
    s.cyl = layoutCylinders(evenAngles(4), [0], [0.46, 0.5, 0.49, 0.45])
    s.compression = 9.0
    s.inertia = 0.11
    s.breath = 1.15
    s.blown = "turbo"
    s.boostBar = 1.1
    s.spool = 0.72
    s.whistle = 0.9
    s.bov = "flutter"
    s.headerDia = 0.042
    s.exhaust = [
      { len: 1.1, dia: 0.064, lossHz: 9500, gain: 0.98 },
      { len: 0.42, dia: 0.11, lossHz: 4200, gain: 0.95 },
      { len: 0.48, dia: 0.064, lossHz: 9200, gain: 0.98 },
    ]
    s.steep = 1.12
    s.crackle = 0.48
    s.runnerLen = 0.28
    s.plenum = 3.2
    s.inLevel = 0.45
  },

  "nissan-350z": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(6),
      [0, 1],
      [0.52, 0.58, 0.5, 0.56, 0.53, 0.57],
    )
    s.compression = 10.3
    s.inertia = 0.15
    s.exhaust = [
      { len: 1.15, dia: 0.06, lossHz: 9500, gain: 0.98 },
      { len: 0.4, dia: 0.115, lossHz: 3800, gain: 0.945 },
      { len: 0.5, dia: 0.06, lossHz: 9500, gain: 0.98 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.2
    s.steep = 1.12
    s.crackle = 0.25
    s.inLevel = 0.38
  },

  "aston-martin-db12": (s) => {
    s.cyl = layoutCylinders(
      evenAngles(8),
      [0, 1, 1, 0, 1, 0, 0, 1],
      [0.52, 0.57, 0.51, 0.59, 0.53, 0.55, 0.6, 0.54],
    )
    s.compression = 9.5
    s.inertia = 0.2
    s.blown = "turbo"
    s.boostBar = 0.9
    s.spool = 0.8
    s.whistle = 0.65
    s.bov = "blow-off"
    s.exhaust = [
      { len: 1.05, dia: 0.064, lossHz: 9800, gain: 0.98 },
      { len: 0.42, dia: 0.125, lossHz: 3800, gain: 0.95 },
      { len: 0.5, dia: 0.062, lossHz: 9500, gain: 0.98 },
    ]
    s.crossAfter = 0
    s.crossMix = 0.35
    s.steep = 1.05
    s.crackle = 0.45
    s.startBypass = 0.5
  },
}

export function carAudioSpecFor(car: CarSpec): EngineAudioSpec {
  const e = car.physics.engine
  const t = car.physics.transmission
  const s = createDefaultEngineAudioSpec()

  s.name = car.name
  s.litres = e.config.displacementL
  s.idle = e.idleRPM
  s.redline = e.redlineRPM
  s.inertia = Math.max(0.03, e.engineInertia)
  s.mass = car.physics.mass.chassis
  s.vmax = car.tested.topSpeedKmh
  s.gears = t.gearRatios.length
  s.shiftTime = t.shiftTimeManual

  const banks = e.config.layout === "inline" ? [0] : [0, 1]
  s.cyl = layoutCylinders(evenAngles(e.config.cylinders), banks, [0.55])
  s.exhaust = [
    { len: 1.0, dia: 0.062, lossHz: 9000, gain: 0.98 },
    { len: 0.45, dia: 0.12, lossHz: 3600, gain: 0.94 },
    { len: 0.5, dia: 0.06, lossHz: 8500, gain: 0.98 },
  ]

  if (e.turbo) {
    const maxBar = e.turbo.boostCurve.reduce(
      (mx, [, v]) => Math.max(mx, v),
      0.8,
    )
    s.blown = "turbo"
    s.boostBar = maxBar
    s.bov = "blow-off"
  }

  const tweak = CAR_TWEAKS[car.id]
  if (tweak) tweak(s, car)

  return s
}
