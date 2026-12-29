import type { EngineAudioSpec } from "./types"

export const PI = Math.PI
export const TWO_PI = PI * 2
export const RATE = 48000
export const SR = RATE * 2
export const DT = 1.0 / SR

export const PATM = 101325.0
export const RGAS = 287.0
export const GAM = 1.33

export function clampd(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x
}

export function smooth01(x: number): number {
  const t = clampd(x, 0, 1)
  return t * t * (3 - 2 * t)
}

export function lpCoef(fc: number, sr = SR): number {
  return 1.0 - Math.exp((-TWO_PI * fc) / sr)
}

export class Rng {
  s: number

  constructor(seed = 0x9e3779b9) {
    this.s = seed >>> 0
  }

  next(): number {
    let s = this.s
    s = (s ^ (s << 13)) >>> 0
    s = (s ^ (s >>> 17)) >>> 0
    s = (s ^ (s << 5)) >>> 0
    this.s = s
    return s
  }

  uni(): number {
    return this.next() * (1.0 / 4294967296.0)
  }

  bi(): number {
    return this.uni() * 2.0 - 1.0
  }

  gauss(): number {
    return (this.uni() + this.uni() + this.uni() + this.uni() - 2.0) * 1.732
  }
}

export class OnePole {
  a = 1
  z = 0

  set(fc: number, sr = SR): void {
    this.a = lpCoef(fc, sr)
  }

  lp(x: number): number {
    this.z += this.a * (x - this.z)
    return this.z
  }

  hp(x: number): number {
    this.z += this.a * (x - this.z)
    return x - this.z
  }

  clone(): OnePole {
    const o = new OnePole()
    o.a = this.a
    o.z = this.z
    return o
  }
}

export class Biquad {
  b0 = 1
  b1 = 0
  b2 = 0
  a1 = 0
  a2 = 0
  z1 = 0
  z2 = 0

  bandpass(f: number, q: number, sr: number): void {
    const w = (TWO_PI * f) / sr
    const al = Math.sin(w) / (2 * q)
    const a0 = 1 + al
    this.b0 = al / a0
    this.b1 = 0
    this.b2 = -this.b0
    this.a1 = (-2 * Math.cos(w)) / a0
    this.a2 = (1 - al) / a0
  }

  lowpass(f: number, q: number, sr: number): void {
    const w = (TWO_PI * f) / sr
    const al = Math.sin(w) / (2 * q)
    const a0 = 1 + al
    const c = Math.cos(w)
    this.b1 = (1 - c) / a0
    this.b0 = this.b1 / 2
    this.b2 = this.b0
    this.a1 = (-2 * c) / a0
    this.a2 = (1 - al) / a0
  }

  run(x: number): number {
    const y = this.b0 * x + this.z1
    this.z1 = this.b1 * x - this.a1 * y + this.z2
    this.z2 = this.b2 * x - this.a2 * y
    return y
  }

  clone(): Biquad {
    const b = new Biquad()
    b.b0 = this.b0
    b.b1 = this.b1
    b.b2 = this.b2
    b.a1 = this.a1
    b.a2 = this.a2
    b.z1 = this.z1
    b.z2 = this.z2
    return b
  }
}

export class Delay {
  buf = new Float32Array(16)
  mask = 15
  w = 0

  init(maxSamples: number): void {
    let n = 16
    const target = Math.floor(maxSamples) + 8
    while (n < target) n <<= 1
    this.buf = new Float32Array(n)
    this.mask = n - 1
    this.w = 0
  }

  write(x: number): void {
    this.buf[this.w & this.mask] = x
    this.w++
  }

  read(d: number): number {
    const i = Math.floor(d)
    const f = d - i
    const idx0 = (this.w - i) & this.mask
    const idx1 = (this.w - i - 1) & this.mask
    return this.buf[idx0] * (1 - f) + this.buf[idx1] * f
  }

  clone(): Delay {
    const d = new Delay()
    d.buf = new Float32Array(this.buf)
    d.mask = this.mask
    d.w = this.w
    return d
  }
}

export class Pipe {
  fwd = new Delay()
  bwd = new Delay()
  lossF = new OnePole()
  lossB = new OnePole()
  D = 10
  S = 1e-3
  Z = 1
  Y = 1
  g = 1
  steep = 0
  shF = 0
  outF = 0
  outB = 0

  init(
    len: number,
    area: number,
    c: number,
    rho: number,
    lossHz: number,
    gain: number,
    steepness: number,
  ): void {
    this.S = area
    this.Z = (rho * c) / area
    this.Y = 1 / this.Z
    this.D = Math.max(3.0, (len / c) * SR)
    this.fwd.init(this.D * 1.5 + 8)
    this.bwd.init(this.D * 1.5 + 8)
    this.lossF.set(lossHz)
    this.lossB.set(lossHz)
    this.g = gain
    this.steep = steepness
  }

  arrive(speed: number, rasp = 1): void {
    const k = clampd(this.outF * 8.9e-6 * this.steep * rasp, -0.14, 0.14)
    this.shF += 0.25 * (k - this.shF)
    this.receive(speed, this.shF)
  }

  receive(speed: number, shift: number): void {
    const d = this.D / speed
    this.outF =
      this.lossF.lp(this.fwd.read(Math.max(1.0, d * (1 - shift)))) * this.g
    this.outB = this.lossB.lp(this.bwd.read(Math.max(1.0, d))) * this.g
  }

  send(inF: number, inB: number): void {
    this.fwd.write(inF)
    this.bwd.write(inB)
  }

  clone(): Pipe {
    const p = new Pipe()
    p.fwd = this.fwd.clone()
    p.bwd = this.bwd.clone()
    p.lossF = this.lossF.clone()
    p.lossB = this.lossB.clone()
    p.D = this.D
    p.S = this.S
    p.Z = this.Z
    p.Y = this.Y
    p.g = this.g
    p.steep = this.steep
    p.shF = this.shF
    p.outF = this.outF
    p.outB = this.outB
    return p
  }
}

// Zero-allocation out-parameter for valveFlow's Upipe
export let lastValveUPipe = 0

export function valveFlow(
  Pc: number,
  Tc: number,
  V: number,
  PpIn: number,
  Tp: number,
  Z: number,
  A: number,
): number {
  const Pp = PpIn < 0.1 * PATM ? 0.1 * PATM : PpIn
  const d = Pc - Pp
  const out = d >= 0
  const Pu = out ? Pc : Pp
  const Pd = out ? Pp : Pc
  const Tu = out ? Tc : Tp
  const rho = Pu / (RGAS * Tu)
  const rat = Math.min(6.0, Pu / Pd) * (out ? Tp / Tc : 1.0)
  const comp = (GAM * Pc * DT) / V
  const Zt = out ? Z * rat + comp : Z + comp * rat
  const k = (2 * A * A) / rho
  let U =
    0.5 * (-k * Zt + Math.sqrt(k * k * Zt * Zt + 4 * k * Math.abs(d)))
  U = Math.min(U, 0.67 * A * Math.sqrt(RGAS * Tu))
  if (!out) {
    lastValveUPipe = -U
    return (-U * Math.max(0.1 * PATM, Pp - Z * U)) / (RGAS * Tp)
  }
  lastValveUPipe = U * rat
  return U * rho
}

export class Pulse {
  fast = new OnePole()
  slow = new OnePole()

  constructor() {
    this.fast.set(1050)
    this.slow.set(27)
  }

  relative(x: number, floor: number, peak: number): number {
    const level = this.fast.lp(x)
    return clampd(level / (this.slow.lp(level) + floor), 0, peak)
  }
}

class Teeth {
  phase = 0
  depth = 1
  pace = 1

  reset(): void {
    this.phase = 0
    this.depth = 1
    this.pace = 1
  }

  run(hz: number, rng: Rng, worn: number): number {
    this.phase += hz * this.pace * DT
    if (this.phase >= 1) {
      this.phase -= 1
      this.depth = 1 + 0.48 * rng.bi()
      if (worn > 0) this.pace = 1 + 0.3 * worn * rng.bi()
    }
    const edge = Math.abs(this.phase - 0.5)
    return (
      this.depth *
        (Math.max(0, 1 - 13 * edge) +
          0.35 * Math.max(0, 1 - 16 * (0.5 - edge))) -
      0.099
    )
  }
}

export class ReductionDrive {
  static readonly DRIVEN = 44
  static readonly ARMATURE = 10

  ring = 114
  ratio = 1
  size = 1
  initialCold = 1
  time = 0
  turns = 0
  w = 0
  current = 0
  load = 0
  twist = -0.002
  impact = 0
  force = 0
  overrun = 0
  release = 0
  tap = 0
  coastGain = 1
  powered = false
  active = false
  bike = false
  sprag = false
  diesel = false

  rod = new Biquad()
  airLp = new Biquad()
  block = new Biquad()
  bell = new Biquad()
  cover = new Biquad()
  mount = new Biquad()
  head = new Biquad()
  shell = new Biquad()
  low = new Biquad()
  high = new OnePole()
  airHp = new OnePole()

  clatter = 0
  chunk = 0
  rap = 0
  knock = 0
  blow = 0
  song = 0
  wander = 0
  stress = 0
  settle = 0
  worn = 0
  cylinderLoad = 1
  compact = 0
  heavy = 0

  fly = new Teeth()
  reduction = new Teeth()

  resetState(): void {
    this.ring = 114
    this.ratio = 1
    this.size = 1
    this.initialCold = 1
    this.time = 0
    this.turns = 0
    this.w = 0
    this.current = 0
    this.load = 0
    this.twist = -0.002
    this.impact = 0
    this.force = 0
    this.overrun = 0
    this.release = 0
    this.tap = 0
    this.coastGain = 1
    this.powered = false
    this.active = false
    this.bike = false
    this.sprag = false
    this.diesel = false
    this.clatter = 0
    this.chunk = 0
    this.rap = 0
    this.knock = 0
    this.blow = 0
    this.song = 0
    this.wander = 0
    this.stress = 0
    this.settle = 0
    this.worn = 0
    this.cylinderLoad = 1
    this.compact = 0
    this.heavy = 0
    this.fly.reset()
    this.reduction.reset()
  }

  caseSound(torque: number, pickup: number, rng: Rng): number {
    const vibration = Math.max(0, torque / this.cylinderLoad - 24) / 110
    this.stress +=
      (vibration - this.stress) * DT * (vibration > this.stress ? 1000 : 100)
    this.settle +=
      (this.stress - this.settle) * DT * (this.stress > this.settle ? 20 : 1)
    const shake = Math.min(0.3 * this.stress + 3 * this.settle, 1.5) * rng.bi()
    return (
      (0.04 + (this.bike ? 0.075 : 0.15) * this.compact) *
      pickup *
      (1.4 * this.mount.run(shake) + 0.8 * this.head.run(shake))
    )
  }

  engage(s: EngineAudioSpec, cold: number): void {
    this.resetState()
    const each = s.litres / s.cyl.length
    this.ring = Math.round(114 * clampd(Math.pow(s.litres / 3, 0.2), 0.7, 1.6))
    const pinion = Math.round(clampd(10 * Math.sqrt(0.5 / each), 8, 13))
    this.ratio =
      (this.ring / pinion) * (ReductionDrive.DRIVEN / ReductionDrive.ARMATURE)
    this.size =
      Math.pow(s.litres / 3, 0.67) *
      Math.sqrt(s.compression / 8.8) *
      (s.diesel ? 1.4 : 1)
    this.initialCold = cold
    this.worn = clampd((s.litres - 3) / 1.5, 0, 1)
    this.low.lowpass(3500, 0.6, SR)
    this.high.set(400)
    this.cylinderLoad = (each * 2 * s.compression) / 8.8
    const pitch = clampd(
      Math.pow(0.2 / s.inertia, 0.42) * Math.sqrt(s.block[0] / 850),
      0.6,
      1.4,
    )
    this.compact = clampd(3 - s.litres, 0, 1)
    this.heavy = clampd((s.litres - 3) / 3, 0, 1)
    this.ratio *= 1 + 0.25 * this.compact
    this.size *= 1 + 0.35 * this.compact
    this.bike = s.mass < 450
    this.clatter = s.startClatter
    this.ratio *= 1 - 0.38 * this.clatter
    this.size *= 1 + 1.2 * this.clatter
    this.rod.bandpass(1530, 40, SR)
    this.airHp.set(1100)
    this.airLp.lowpass(6000, 0.7, SR)
    this.shell.bandpass(330 * pitch, 4, SR)
    this.mount.bandpass(480 * pitch, 5, SR)
    this.head.bandpass(1500 * pitch, 2, SR)
    this.sprag = s.spragStart
    this.diesel = s.diesel
    this.block.bandpass(550 * pitch, 9, SR)
    this.bell.bandpass(1110 * pitch, this.sprag ? 5 : 8, SR)
    this.cover.bandpass((this.sprag ? 2100 : 2600) * pitch, 3, SR)
    this.active = true
  }

  step(s: EngineAudioSpec, omega: number, cold: number, key: boolean): number {
    if (!this.active) {
      if (!key) return 0
      this.engage(s, cold)
    }
    const prev = this.time
    this.time += DT
    if (prev === 0) this.impact = 0.63
    if (prev < 0.018 && this.time >= 0.018) this.impact = 1.75
    const on = key && this.time >= 0.038
    if (this.powered && !on) this.release = 0.037
    if (!key) this.coastGain -= this.coastGain * s.starterDecay * DT
    if (this.release > 0 && (this.release -= DT) <= 0) this.impact = 0.14
    this.powered = on

    const k =
      0.011 *
      (0.8 + 0.2 * this.initialCold) *
      clampd(this.current / (40 + this.current) + 0.16, 0.2, 1.0)
    const voltage = 12.6 - this.current * (0.006 + cold * 0.009)
    this.current = Math.max(
      0,
      this.current +
        (((on ? voltage - k * this.w : 0) - 0.014 * this.current) * DT) /
          0.000032,
    )
    const slip = this.w / this.ratio - omega
    const free = on || this.release > 0 ? clampd(-slip / 30, 0, 1) : 0
    this.overrun += (free - this.overrun) * DT * 250
    this.twist = on ? Math.max(-0.002, this.twist + slip * DT) : -0.002
    if (this.twist > 0 && this.load === 0 && slip > 0) {
      this.tap =
        (this.time < 0.1
          ? 0.83 - 0.65 * this.compact - 0.45 * this.heavy
          : 0.83) * Math.min(2.5, slip)
    }
    if (
      this.clatter > 0 &&
      this.twist > 0 &&
      this.load === 0 &&
      this.time > 0.06
    ) {
      this.chunk = 1
    }
    this.load =
      this.twist > 0 ? Math.max(0, 36000 * this.twist + 36 * slip) : 0
    const drag = 0.00028 * this.w + 0.045
    this.w = Math.max(
      0,
      this.w +
        ((k * this.current - drag - this.load / (0.84 * this.ratio * this.size)) *
          DT) /
          (0.000123 * (1 + 0.8 * this.compact)),
    )
    this.turns += (omega * DT) / TWO_PI
    if (!key && this.w === 0 && this.impact < 1e-6) this.active = false
    return this.load
  }

  sound(omega: number, rng: Rng, gearLevel: number): number {
    if (!this.active) return 0
    const tooth = this.fly.run((omega * this.ring) / TWO_PI, rng, this.worn)
    const gear =
      gearLevel *
      this.reduction.run(
        (this.w * ReductionDrive.ARMATURE) / TWO_PI,
        rng,
        this.worn,
      )
    const least = this.diesel ? 0.25 * Math.min(1, this.w / 400) : 0
    const strain = this.load / (100 * this.size)
    this.force +=
      (Math.max(strain, least) - this.force) *
      DT *
      (this.force < strain ? 1100 : 125 - 80 * this.heavy)
    const rolling = this.w / 1200
    this.tap -= this.tap * DT * 310
    this.knock += (this.tap - this.knock) * DT * 1500
    this.impact -= this.impact * DT * 71
    this.blow += (this.impact - this.blow) * DT * 1500
    const grain = rng.bi() + 0.42
    if (this.sprag) {
      const strike = rng.bi()
      const brush = rolling * rng.bi()
      const rub = rng.bi() * (0.2 + Math.abs(tooth) + Math.abs(gear))
      const reductionRub = rng.bi() * Math.abs(gear)
      const scrape = reductionRub + rng.bi() * Math.abs(tooth)
      const contact = Math.min(this.blow, 0.55) * (strike + 0.15)
      const hit = contact + 0.5 * this.knock * grain
      const pull = 0.85 * this.force + this.current / 650
      const drive =
        pull *
        (0.8 * tooth +
          0.5 * gear +
          0.4 * rub +
          0.15 * scrape +
          0.08 * brush)
      const caseIn = drive + hit
      return (
        0.05 *
        (2.1 * this.block.run(caseIn) +
          2.7 * this.bell.run(caseIn) +
          2.1 * this.cover.run(caseIn + 0.35 * pull * scrape) +
          this.shell.run(drive + 4 * hit) +
          0.1 * contact +
          0.04 * drive)
      )
    }
    const mesh =
      1.05 *
      this.blow *
      (1 -
        (this.bike ? 0.93 : 0.84) * this.compact +
        2.2 * this.heavy +
        0.8 * this.clatter) *
      (rng.bi() + 0.15)
    const hit = mesh + (0.6 - 0.5 * this.compact) * this.knock * grain
    const brush = rolling * rng.bi() * (1 - 0.65 * this.clatter)
    const grip = 1 - 0.92 * this.clatter
    if (this.clatter > 0) {
      this.chunk -= this.chunk * DT * 14
      this.rap += (this.chunk * this.chunk - this.rap) * DT * 450
    }
    const loose =
      this.clatter > 0
        ? 2.4 *
          this.clatter *
          this.rap *
          rng.bi() *
          (0.4 + 0.6 * Math.abs(tooth))
        : 0
    const rub = rng.bi() * (0.2 + Math.abs(tooth) + Math.abs(gear))
    const x =
      loose +
      grip * this.force * (0.52 * tooth + 0.69 * rub) +
      0.15 * brush +
      (0.29 * this.force + this.current / 4500 + 0.06 * rolling) * gear +
      this.overrun * (0.13 * tooth + 0.13 * rub)
    const y =
      (2.8 - 2 * this.compact + 2.5 * this.clatter) *
        this.block.run(x + hit) +
      (2.3 + 5 * this.compact * grip) * this.bell.run(x + hit) +
      (1 + 1.8 * this.heavy - 0.5 * this.compact + 1.5 * this.clatter) *
        this.cover.run(x + hit - 0.5 * mesh)
    const whir =
      this.worn > 0
        ? this.low.run(this.high.hp(rng.bi())) *
          this.worn *
          (0.6 * rolling + 0.4 * this.force)
        : 0
    let small = 0
    if (this.compact > 0) {
      this.wander += (rng.bi() - this.wander) * DT * 60
      this.song +=
        ((this.w * ReductionDrive.ARMATURE) / TWO_PI) *
        (this.bike ? 0.364 : 0.535) *
        (1 + 0.025 * this.wander) *
        DT
      this.song -= Math.floor(this.song)
      const a = TWO_PI * this.song
      const amp = (0.1 + this.force) * smooth01((this.w - 300) / 500)
      const tone =
        amp *
        (0.45 * Math.sin(2 * a) +
          0.08 * Math.sin(3 * a + 1) +
          0.35 * Math.sin(4 * a + 2))
      const air =
        this.airLp.run(this.airHp.hp(rng.bi())) * (0.4 * rolling + this.force)
      small =
        gearLevel *
        this.compact *
        (1 - 0.65 * this.clatter) *
        (tone + 0.8 * air + 3 * this.rod.run(tone + air))
    }
    const soft =
      1 -
      (0.6 * this.compact + 0.6 * this.heavy) *
        (1 - smooth01((this.time - 0.03) / 0.1))
    return (
      0.05 *
      soft *
      (y +
        this.shell.run(x + 1.5 * hit) +
        mesh * 0.1 +
        (0.09 + (this.bike ? -0.05 : 0.79) * this.compact) * x +
        whir +
        small)
    )
  }
}

export class KickStart {
  static readonly KNOCK = 0.3
  static readonly CLACK = 0.045

  fired = false
  time = 0
  turns = 0
  push = 0
  thump = 0
  clack = 0
  knock = 0
  hit = 0
  mesh = 0
  stage = 0
  lever = new Biquad()
  gears = new Biquad()
  casing = new Biquad()
  soft = new OnePole()

  engage(s: EngineAudioSpec): void {
    this.fired = false
    this.time = 0
    this.turns = 0
    this.push = 0
    this.thump = 0
    this.clack = 0
    this.knock = 0
    this.hit = 0
    this.mesh = 0
    this.stage = 0
    const pitch = Math.sqrt(s.block[0] / 1300)
    this.lever.bandpass(260 * pitch, 2, SR)
    this.casing.bandpass(900 * pitch, 1.2, SR)
    this.gears.bandpass(2500 * pitch, 1, SR)
    this.soft.set(7000)
  }

  step(omega: number, cold: number, on: boolean): number {
    if (!on) {
      this.stage = 0
      this.time = 0
      this.push = 0
      return 0
    }
    if (this.stage === 0) {
      this.stage = 1
      this.time = 0
      this.turns = 0
      this.thump = 1
    }
    this.time += DT
    if (this.stage === 1 && this.time > 0.07) {
      this.stage = 2
      this.clack = 1
    }
    if (this.stage === 2 && (this.turns > 2.4 || this.time > 0.3)) {
      this.stage = 3
      this.time = 0
      this.thump = 0.3
      this.clack = 0.1
    }
    if (this.stage === 3 && this.time > 0.075) {
      this.stage = 4
      this.clack = 0.07
      this.thump = 0.15
    }
    this.push +=
      ((this.stage === 2 ? clampd(1.15 - omega / (125 - 25 * cold), 0, 1) : 0) -
        this.push) *
      DT *
      300
    if (this.stage === 2) this.turns += (omega * DT) / TWO_PI
    return 24 * this.push
  }

  sound(rng: Rng): number {
    this.thump -= this.thump * DT * 90
    this.knock += (this.thump - this.knock) * DT * 900
    this.clack -= this.clack * DT * 330
    this.hit += (this.clack - this.hit) * DT * 5000
    this.mesh +=
      ((this.stage === 2 ? 0.3 + 0.7 * this.push : this.stage === 3 ? 0.25 : 0) -
        this.mesh) *
      DT *
      100
    if (this.knock < 1e-6 && this.hit < 1e-6 && this.mesh < 1e-6) return 0
    const n = rng.bi()
    const low = this.lever.run(this.knock * (0.6 + n))
    const x = this.hit * (0.4 + n) + 0.065 * this.mesh * n
    return this.soft.lp(
      KickStart.KNOCK * low +
        KickStart.CLACK * (this.casing.run(x) + 1.2 * this.gears.run(x) + 0.25 * x),
    )
  }
}
