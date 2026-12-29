export type EngineKind = "four-stroke" | "two-stroke" | "rotary"
export type BlownType = "none" | "turbo" | "roots"
export type ValveType = "none" | "blow-off" | "flutter"

export const enum MicPosition {
  Outside = 0,
  EngineBay = 1,
  Cabin = 2,
}

export function micForCamMode(camMode: number): MicPosition {
  if (camMode === 2) return MicPosition.EngineBay
  if (camMode === 3) return MicPosition.Cabin
  return MicPosition.Outside
}

export interface CylSpec {
  fireDeg: number
  bank: number
  headerLen: number
  header: number // -1 = its own header
}

export interface PipeSpec {
  len: number // metres
  dia: number // metres
  lossHz: number // Hz
  gain: number // 0..1
}

export interface EngineAudioSpec {
  name: string
  blurb: string
  kind: EngineKind
  diesel: boolean
  reductionStart: boolean
  startLoud: number
  startClatter: number
  starterGear: number
  starterDull: number
  starterDecay: number
  fadeCrank: boolean
  spragStart: boolean
  caseLevel: number
  coldTurns: number
  startOpen: number
  startBypass: number
  bypassRev: number
  bypassHold: number
  bypassClose: number
  startHiss: number
  hissBack: number
  startFast: number
  startFlare: number
  pumpInjector: boolean
  cyl: CylSpec[]

  litres: number
  boreStroke: number
  compression: number
  rodRatio: number
  idle: number
  redline: number
  inertia: number
  breath: number
  evo: number
  evc: number
  ivo: number
  ivc: number
  walls: number
  friction: number
  burnVar: number
  topVar: number
  burnDur: number
  flap: boolean

  headerDia: number
  exhaust: PipeSpec[]
  crossAfter: number
  crossMix: number
  steep: number
  topRasp: number
  exNoise: number
  idleHiss: number
  intakeHiss: number
  turboHiss: number
  idleEdge: number
  airHz: number
  stackSpacing: number
  deep: number
  puffs: number
  chatter: number

  runnerLen: number
  plenum: number
  ductLen: number
  runnerLoss: number

  blown: BlownType
  boostBar: number
  spool: number
  whistle: number
  bov: ValveType

  plain: boolean
  bare: number
  crackle: number
  brakeCrackle: number
  catalyst: number
  exLevel: number
  inLevel: number
  mechLevel: number
  gearWhine: number
  dryClutch: number
  block: [number, number, number]

  mass: number
  vmax: number
  gears: number
  spread: number
  shiftTime: number
  grip: number
  squeal: number
  pedalTime: number
  propeller: boolean
  propGear: number
  propBlades: number
  propLevel: number
}

export interface AudioFrameInput {
  rpm: number
  throttle: number
  brake: number
  speedMs: number
  slipRatio: number
  gear: number
  ignitionOn: boolean
  cranking: boolean
  sparkCut: boolean
  mic: MicPosition
  volume: number
  paused: boolean
  glide: number
}

export function createDefaultEngineAudioSpec(): EngineAudioSpec {
  return {
    name: "Default",
    blurb: "",
    kind: "four-stroke",
    diesel: false,
    reductionStart: true,
    startLoud: 2.5,
    startClatter: 0,
    starterGear: 1,
    starterDull: 0,
    starterDecay: 0,
    fadeCrank: false,
    spragStart: false,
    caseLevel: 1,
    coldTurns: 0,
    startOpen: 0,
    startBypass: 0,
    bypassRev: 0,
    bypassHold: 2,
    bypassClose: 0,
    startHiss: 1,
    hissBack: 1.5,
    startFast: 500,
    startFlare: 0.2,
    pumpInjector: false,
    cyl: [],

    litres: 2,
    boreStroke: 1.0,
    compression: 10.5,
    rodRatio: 1.7,
    idle: 850,
    redline: 6500,
    inertia: 0.12,
    breath: 1.0,
    evo: 128,
    evc: 374,
    ivo: 346,
    ivc: 588,
    walls: 1.0,
    friction: 1.0,
    burnVar: 0.03,
    topVar: 1,
    burnDur: 52,
    flap: false,

    headerDia: 0.042,
    exhaust: [],
    crossAfter: -1,
    crossMix: 0,
    steep: 1.0,
    topRasp: 1,
    exNoise: 1.0,
    idleHiss: 1.0,
    intakeHiss: 1.0,
    turboHiss: 1.0,
    idleEdge: 0,
    airHz: 11000,
    stackSpacing: 0,
    deep: 1,
    puffs: 1,
    chatter: 0,

    runnerLen: 0.32,
    plenum: 3.0,
    ductLen: 0.45,
    runnerLoss: 0,

    blown: "none",
    boostBar: 0,
    spool: 1.0,
    whistle: 1.0,
    bov: "none",

    plain: false,
    bare: 0,
    crackle: 0.0,
    brakeCrackle: 1,
    catalyst: 0.0,
    exLevel: 1,
    inLevel: 0.35,
    mechLevel: 0.18,
    gearWhine: 0,
    dryClutch: 0,
    block: [850, 1900, 3600],

    mass: 1400,
    vmax: 260,
    gears: 6,
    spread: 4.2,
    shiftTime: 0.22,
    grip: 0.9,
    squeal: 1.0,
    pedalTime: 0.2,
    propeller: false,
    propGear: 1.0,
    propBlades: 3,
    propLevel: 0.5,
  }
}

export function layoutCylinders(
  deg: number[],
  bank: number[],
  headerLen: number[],
): CylSpec[] {
  const v: CylSpec[] = []
  for (let i = 0; i < deg.length; i++) {
    v.push({
      fireDeg: deg[i],
      bank: bank[i % bank.length],
      headerLen: headerLen[i % headerLen.length],
      header: -1,
    })
  }
  return v
}

export function evenAngles(n: number, cycle = 720): number[] {
  const d: number[] = []
  for (let i = 0; i < n; i++) d.push((i * cycle) / n)
  return d
}
