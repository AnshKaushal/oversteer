import { Biquad, Delay, OnePole, PI, RATE, smooth01 } from "./dsp"
import type { EngineSynth } from "./engineSynth"
import { MicPosition } from "./types"

class Space {
  private readonly fdn: [Delay, Delay, Delay, Delay] = [
    new Delay(),
    new Delay(),
    new Delay(),
    new Delay(),
  ]
  private readonly ground: [Delay, Delay] = [new Delay(), new Delay()]
  private readonly fl = new Float64Array(4)
  private readonly fTmp = new Float64Array(4)
  private readonly fdLp: [OnePole, OnePole, OnePole, OnePole] = [
    new OnePole(),
    new OnePole(),
    new OnePole(),
    new OnePole(),
  ]
  private readonly dcOut: [OnePole, OnePole] = [new OnePole(), new OnePole()]
  private readonly boom: [Biquad, Biquad] = [new Biquad(), new Biquad()]

  outL = 0
  outR = 0

  constructor() {
    const len = [0.0297, 0.0371, 0.0411, 0.0437]
    for (let i = 0; i < 4; i++) {
      this.fdn[i].init(len[i] * RATE)
      this.fl[i] = len[i] * RATE
      this.fdLp[i].set(2600, RATE)
    }
    this.ground[0].init(400)
    this.ground[1].init(400)
    for (let c = 0; c < 2; c++) {
      this.dcOut[c].set(30, RATE)
      this.boom[c].bandpass(95, 0.9, RATE)
    }
  }

  run(LIn: number, RIn: number, m: number, wet: number): void {
    let L = LIn
    let R = RIn
    if (m === 2) {
      L += 0.9 * this.boom[0].run(L)
      R += 0.9 * this.boom[1].run(R)
    }
    this.ground[0].write(L)
    this.ground[1].write(R)
    if (m === 0) {
      L += 0.3 * this.ground[0].read(173)
      R += 0.3 * this.ground[1].read(191)
    }
    let sum = 0
    for (let i = 0; i < 4; i++) {
      const v = this.fdLp[i].lp(this.fdn[i].read(this.fl[i])) * 0.8
      this.fTmp[i] = v
      sum += v
    }
    for (let i = 0; i < 4; i++) {
      this.fdn[i].write(((i & 1) !== 0 ? R : L) * 0.5 + this.fTmp[i] - 0.5 * sum)
    }
    L += wet * (this.fTmp[0] + this.fTmp[2] - this.fTmp[3]) * 1.4
    R += wet * (this.fTmp[1] + this.fTmp[3] - this.fTmp[2]) * 1.4
    this.outL = this.dcOut[0].hp(L)
    this.outR = this.dcOut[1].hp(R)
  }
}

export class Studio {
  private static readonly TAPS = 47

  mic: MicPosition = MicPosition.Outside
  volume = 0.8
  levelControl = 1.0

  private readonly scene = new Space()
  private readonly airPath = new Space()
  private readonly hissPath = new Space()

  private readonly fir = new Float64Array(Studio.TAPS)
  private readonly hist: Float64Array[] = Array.from(
    { length: 10 },
    () => new Float64Array(Studio.TAPS),
  )
  private readonly sTmp = new Float64Array(10)
  private pos = 0

  private readonly wall: [Biquad, Biquad] = [new Biquad(), new Biquad()]
  private readonly exLp: [Biquad, Biquad] = [new Biquad(), new Biquad()]
  private readonly inLp = new Biquad()
  private readonly meLp = new Biquad()

  private readonly hissWall: [Biquad, Biquad] = [new Biquad(), new Biquad()]
  private readonly hissEx: [Biquad, Biquad] = [new Biquad(), new Biquad()]
  private readonly hissIn = new Biquad()

  private env = 0
  private gain = 0.3
  private lift = 1

  constructor() {
    for (let c = 0; c < 2; c++) {
      this.wall[c].lowpass(620, 0.6, RATE)
      this.exLp[c].lowpass(1500, 0.6, RATE)
      this.hissWall[c] = this.wall[c].clone()
      this.hissEx[c] = this.exLp[c].clone()
    }
    this.inLp.lowpass(1500, 0.6, RATE)
    this.meLp.lowpass(1400, 0.6, RATE)
    this.hissIn = this.inLp.clone()

    let sum = 0
    for (let i = 0; i < Studio.TAPS; i++) {
      const x = i - (Studio.TAPS - 1) / 2.0
      let h = x === 0 ? 0.46 : Math.sin(PI * 0.46 * x) / (PI * x)
      h *=
        0.42 -
        0.5 * Math.cos((2 * PI * i) / (Studio.TAPS - 1)) +
        0.08 * Math.cos((4 * PI * i) / (Studio.TAPS - 1))
      this.fir[i] = h
      sum += h
    }
    for (let i = 0; i < Studio.TAPS; i++) this.fir[i] /= sum
  }

  forget(): void {
    this.env = 0
    this.gain = 0.3
    this.lift = 1
  }

  private static limit(x: number): number {
    const a = Math.abs(x)
    if (a <= 0.6) return x
    const y = 0.6 + 0.38 * Math.tanh((a - 0.6) / 0.38)
    return x < 0 ? -y : y
  }

  renderPlanar(
    e: EngineSynth,
    outL: Float32Array,
    outR: Float32Array,
    frames: number,
    fade0 = 1,
    fade1 = 1,
  ): void {
    const m = this.mic
    const vol = this.volume
    const power = -0.68 * this.levelControl
    const roadLevel = m === 0 ? 0.6 : m === 1 ? 0.3 : 0.8
    const stereoWind = !e.spec.plain && !e.spec.propeller && !e.spec.flap
    e.inCabin = m === MicPosition.Cabin

    const TAPS = Studio.TAPS
    const fir = this.fir
    const hist = this.hist
    const s = this.sTmp

    for (let n = 0; n < frames; n++) {
      for (let k = 0; k < 2; k++) {
        e.step()
        const p = this.pos
        hist[0][p] = e.exL
        hist[1][p] = e.exR
        hist[2][p] = e.intake
        hist[3][p] = e.mech
        hist[4][p] = e.road
        hist[5][p] = e.wind
        hist[6][p] = e.hissDelta[0]
        hist[7][p] = e.hissDelta[1]
        hist[8][p] = e.hissDelta[2]
        hist[9][p] = e.crash
        this.pos = p + 1 === TAPS ? 0 : p + 1
      }

      s.fill(0)
      for (let i = 0; i < TAPS; i++) {
        let j = this.pos + i
        if (j >= TAPS) j -= TAPS
        const w = fir[i]
        for (let q = 0; q < 10; q++) {
          s[q] += w * hist[q][j]
        }
      }

      let L: number
      let R: number
      let wet: number
      if (m === 0) {
        L = s[0] + 0.55 * s[2] + 0.8 * s[3]
        R = s[1] + 0.55 * s[2] + 0.8 * s[3]
        wet = 0.16
      } else if (m === 1) {
        const x = 1.5 * s[2] + 2.6 * s[3]
        L = 0.45 * this.exLp[0].run(s[0]) + x
        R = 0.45 * this.exLp[1].run(s[1]) + x
        wet = 0.1
      } else {
        const x =
          1.2 * this.inLp.run(s[2]) +
          1.2 * this.meLp.run(s[3]) +
          0.1 * s[2]
        L = this.wall[0].run(s[0]) * 0.85 + 0.05 * s[0] + x
        R = this.wall[1].run(s[1]) * 0.85 + 0.05 * s[1] + x
        wet = 0.05
      }

      this.scene.run(L, R, m, wet)
      L = this.scene.outL
      R = this.scene.outR

      const wBase = roadLevel * s[5]
      this.airPath.run(wBase, wBase, m, wet)
      const wl = this.airPath.outL
      const wr = this.airPath.outR

      // Compute auto-leveler on engine/intake/mech only so tyre screech never ducks the engine
      const pk = 0.5 * (L * L + R * R)
      this.env += (pk > this.env ? 0.0009 : 0.0001) * (pk - this.env)
      const lvl = Math.sqrt(this.env) + 1e-4
      const g = Math.pow(lvl / 0.9, power) * 0.24
      this.gain += 0.002 * (Math.min(g, 2.5) - this.gain)
      const start = e.startSounds()
      this.lift += ((start ? 1.41 : 1) - this.lift) * (start ? 0.004 : 0.00003)
      const fade = (fade0 + ((fade1 - fade0) * n) / frames) * this.lift
      const amp = this.gain * vol * fade * 1.15
      L = (L + roadLevel * s[4]) * amp
      R = (R + roadLevel * s[4]) * amp

      if (stereoWind) {
        e.airflow(m)
        L += (e.lastAirL - this.gain * wl) * vol * fade * 1.15
        R += (e.lastAirR - this.gain * wr) * vol * fade * 1.15
      }

      for (let i = 6; i < 8; i++) {
        if (m === 1) s[i] = 0.45 * this.hissEx[i - 6].run(s[i])
        if (m === 2) s[i] = 0.85 * this.hissWall[i - 6].run(s[i]) + 0.05 * s[i]
      }
      const inlet =
        m === 0
          ? 0.55 * s[8]
          : m === 1
            ? 1.5 * s[8]
            : 1.2 * this.hissIn.run(s[8]) + 0.1 * s[8]
      this.hissPath.run(s[6] + inlet, s[7] + inlet, m, wet)
      const amount = amp * smooth01(e.hissBlend)
      L += this.hissPath.outL * amount
      R += this.hissPath.outR * amount

      const crashGain = vol * fade * 0.55
      L += s[9] * crashGain
      R += s[9] * crashGain

      outL[n] = Studio.limit(L)
      outR[n] = Studio.limit(R)
    }
  }
}
