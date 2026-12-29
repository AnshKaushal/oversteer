import {
  Biquad,
  Delay,
  DT,
  GAM,
  KickStart,
  lastValveUPipe,
  lpCoef,
  OnePole,
  PATM,
  PI,
  Pipe,
  Pulse,
  RATE,
  ReductionDrive,
  RGAS,
  Rng,
  smooth01,
  SR,
  TWO_PI,
  valveFlow,
  clampd,
} from "./dsp"
import type { EngineAudioSpec } from "./types"

interface Cylinder {
  fireDeg: number
  bank: number
  headerLen: number
  header: number
  V: number
  P: number
  T: number
  m: number
  mf: number
  back: number
  Q: number
  xb: number
  burnStart: number
  burnDur: number
  premixed: number
  flash: number
  armed: boolean
  burning: boolean
  fires: boolean
  Ux: number
  trim: number
  Pcc: number
  lastPh: number
  runner: Pipe
}

interface Header {
  pipe: Pipe
  bank: number
  U: number
  Ulast: number
}

interface Bank {
  pipes: Pipe[]
  heads: number[]
  tip: OnePole
  edge: OnePole
  n1: OnePole
  n2: OnePole
  air: OnePole
  skipHp: OnePole
  dull: OnePole
  skip: Biquad
  flow: number
  fuel: number
  popEnv: number
  popTail: number
  popAmp: number
  popRise: number
  popTau: number
  panL: number
  panR: number
  pj: number
  fIn: number
  pulse: Pulse
  travel: Delay
  path: Delay
  flight: number
  swirl: OnePole
  distance: number
  tipDelta: number
}

interface AirChannel {
  split: OnePole
  cut: OnePole
  roof: OnePole
  glass: OnePole
  high: OnePole
  edge1: OnePole
  edge2: OnePole
  sway: OnePole
}

export class EngineSynth {
  spec: EngineAudioSpec

  // Output signals read by Studio
  exL = 0
  exR = 0
  intake = 0
  mech = 0
  readonly hissDelta = new Float64Array(3)
  hissBlend = 0
  road = 0
  wind = 0
  crash = 0
  inCabin = false

  private cyls: Cylinder[] = []
  private headers: Header[] = []
  private banks: Bank[] = []
  private duct = new Pipe()
  private ductTip = new OnePole()
  private inNoise = new OnePole()

  private hissHeaders: Header[] = []
  private hissBanks: Bank[] = []
  private quietDuct = new Pipe()
  private quietTip = new OnePole()
  private hissLoss = new OnePole()
  private hissTip = new OnePole()
  private inletDelay = new Delay()
  private inletPulse = new Pulse()
  private suction = 0
  private hissDepth = 0

  private rng = new Rng()
  private airRng = new Rng(0xb5438f91)
  private flow: [AirChannel, AirChannel]
  private drift: [OnePole, OnePole] = [new OnePole(), new OnePole()]
  private buffet: [OnePole, OnePole] = [new OnePole(), new OnePole()]
  private camNoise = new Rng(0x94ac3721)
  private grit = new Rng()
  private plates = new Rng(0x5bd1e995)
  private cam = 0
  private seat = 0
  private head = new Biquad()
  private needle = new Biquad()

  private growl = 0
  private puffing = 1
  private cycle = 720
  private norm = 1
  private Vd = 0
  private Vc = 0
  private crankR = 0
  private rodL = 0
  private pistonA = 0
  private Aex = 0
  private Ain = 0
  private Athr = 0
  private Vpl = 0

  private omega = 0
  private thetaDeg = 0
  private pedal = 0
  private thr = 0
  private thrLP = 0
  private idleTrim = 0.02
  private idleAir = 0
  private idleSpark = 1
  private rateLP = 0
  private lastRpm = 0
  private brake = 0
  private gasTarget = 0
  private brakeTarget = 0
  private clutchTarget = 0
  private clutchPedal = 0
  private want = 0
  private alpha = 0
  private lastOmega = 0
  private pPlenum = PATM
  private boost = 0
  private turbo = 0
  private exFlow = 0
  private exFlowRef = 1
  private throttleFlow = 0
  private plain: boolean
  private loose: number
  private running = 0
  private ease = 1
  private hushed = 0
  private fresh = 0
  private still = 1
  private air = 1
  private hush = 1
  private warm = 1
  private calm = 0.2
  private rush = 0
  private rushRef = 1
  private exDull = 1
  private exBright = 1
  private inDull = 1
  private inBright = 1
  private heat = 0.4
  private torqueLP = 0
  private peakTorque = 100
  private dragK = 0

  private ignition = false
  private firstFuel = false
  private plate = 1
  private cold = 1
  private startT = -1
  private catching = 1
  private goal = 1
  private catchT = 0
  private starter = 0
  private kickT = 0
  private coolT = 0
  private coasting = 0
  private fuelCut = 0
  private limitHold = 0
  private settling = false
  private limiting = false
  private overrun = false
  private cutSpark = false
  private holdRpm = false
  private holdOmega = 0
  private glideT = 0

  // Gearbox & car state (can be driven externally or internally)
  private gear = 0
  private shifting = false
  private locked = false
  private automatic = false
  private launchHold = false
  private stallMode = false
  private bite = 1
  private twist = 0
  private shaftT = 0
  private launchAssist = 0

  private vel = 0
  private accel = 0
  private wheel = 0
  private slip = 0
  private tyreF = 0
  private gTop = 1
  private tcCut = 0
  private showT = 0

  private bovPhase = 0
  private bovT = 0
  private bovAmp = 0
  private lastThr = 0
  private phTurbo = 0
  private phBlower = 0
  private phGear = 0
  private phProp = 0
  private bovLp = new OnePole()
  private bovHp = new OnePole()
  private propLp = new OnePole()
  private propHp = new OnePole()
  private whLp = new OnePole()
  private roadLp = new OnePole()
  private windLp = new OnePole()
  private windHp = new OnePole()
  private scrubLp = new OnePole()
  private sq1 = new Biquad()
  private sq2 = new Biquad()
  private sq3 = new Biquad()
  private treadBp = new Biquad()
  private sqWarble = new OnePole()
  private sqEnv = 0
  private drifting = false
  private wetness = 0
  private offRoad = false
  private gravelBp = new Biquad()
  private sprayBp = new Biquad()
  private clunk = 0
  private wob = 0

  // Crash synthesis state
  private crashThudEnv = 0
  private crashCrunchEnv = 0
  private crashGlassEnv = 0
  private crashIntensity = 0
  private crashThudBp = new Biquad()
  private crashMetal1 = new Biquad()
  private crashMetal2 = new Biquad()
  private crashMetal3 = new Biquad()
  private crashGlassBp = new Biquad()

  // Loose flap
  private push = 0
  private gut = 0
  private tank = 1
  private flapX = -1
  private flapV = 0
  private flowWas = 0
  private leak = 0
  private grip = 1
  private sway = new OnePole()
  private soft = new OnePole()
  private wet = new OnePole()
  private cheeks = new Biquad()

  private res: [Biquad, Biquad, Biquad] = [
    new Biquad(),
    new Biquad(),
    new Biquad(),
  ]
  private cranked = 0
  private breath = 0
  private dullLp = new OnePole()
  private chain = new Rng(0x5bd1e995)
  private link = 0
  private links: [Biquad, Biquad] = [new Biquad(), new Biquad()]
  private clink = 0
  private basket: [Biquad, Biquad, Biquad] = [
    new Biquad(),
    new Biquad(),
    new Biquad(),
  ]
  private tick = 0
  private ringing = 0
  private tickLp = new OnePole()
  private knockHp = new OnePole()
  private mechLp = new OnePole()
  private ringLp1 = new OnePole()
  private ringLp2 = new OnePole()

  private gEx = 1
  private gIn = 1
  private gMech = 1
  private muteExtras = false

  private spark = false
  private kOpen = 0
  private kClose = 0

  private drive = new ReductionDrive()
  private boot = new KickStart()
  private kick = false
  private static readonly KICK = 1.65

  private prevExternalCranking = false
  private compTorque = 0
  private compKnock = 0
  private airOutL = 0
  private airOutR = 0

  constructor(
    spec: EngineAudioSpec,
    calibrate = true,
    seed = 0,
    preCalibrated?: { gEx: number; gIn: number; gMech: number; dragK: number },
  ) {
    this.spec = spec
    this.plain = spec.flap || spec.plain
    this.loose = spec.plain ? 1 : 0
    this.flow = [this.makeAirChannel(), this.makeAirChannel()]

    const mul = (2 * seed + 1) >>> 0
    this.rng.s = (this.rng.s * mul) >>> 0
    this.camNoise.s = (this.camNoise.s * mul) >>> 0
    this.grit.s = (this.grit.s * mul) >>> 0
    this.plates.s = (this.plates.s * mul) >>> 0
    this.airRng.s = (this.airRng.s * mul) >>> 0

    this.build()
    if (preCalibrated) {
      this.gEx = preCalibrated.gEx
      this.gIn = preCalibrated.gIn
      this.gMech = preCalibrated.gMech
      this.dragK = preCalibrated.dragK
    } else if (calibrate) {
      this.calibrateLevels()
    }
  }

  getCalibration(): { gEx: number; gIn: number; gMech: number; dragK: number } {
    return {
      gEx: this.gEx,
      gIn: this.gIn,
      gMech: this.gMech,
      dragK: this.dragK,
    }
  }

  private makeAirChannel(): AirChannel {
    return {
      split: new OnePole(),
      cut: new OnePole(),
      roof: new OnePole(),
      glass: new OnePole(),
      high: new OnePole(),
      edge1: new OnePole(),
      edge2: new OnePole(),
      sway: new OnePole(),
    }
  }

  private shapeHiss(): boolean {
    return !this.plain && !this.muteExtras
  }

  rpm(): number {
    return (this.omega * 60) / TWO_PI
  }

  startSounds(): boolean {
    return this.spec.reductionStart && this.starter > 0
  }

  private lightHold(): number {
    return Math.max(0.25 + 0.1 * this.drive.compact, 0.01 / this.spec.inertia)
  }

  warmStart(): void {
    this.ignition = true
    this.catchT = 0
    this.cold = 0
    this.omega = (this.spec.idle * TWO_PI) / 60
    this.startT = -1
    this.starter = 0
  }

  start(): void {
    this.ignition = true
    this.starter = 5.0
    this.startT = 0
    this.kickT = 0
    this.coolT = 0
    if (this.spec.reductionStart) {
      if (this.rpm() > this.spec.idle * (0.85 + this.lightHold())) {
        this.starter = 0
        this.catchT = 0
        this.startT = -1
        return
      }
      this.drive.engage(this.spec, this.cold)
      this.catchT = 1
      if (this.kick) {
        this.boot.engage(this.spec)
        this.catchT = (this.cold > 0.5 ? EngineSynth.KICK : 0) + 0.13
      }
      return
    }
    this.catchT = 0.35 + 0.3 * this.grit.uni()
  }

  hold(
    rpm: number,
    gas: number,
    cut = false,
    on = true,
    glide = 0,
  ): void {
    this.holdRpm = true
    this.ignition = on
    this.limiting = cut
    this.holdOmega = (Math.max(0, rpm) * TWO_PI) / 60
    this.glideT = glide
    if (glide <= 0) this.omega = this.holdOmega
    this.gasTarget = this.pedal = clampd(gas, 0, 1)
  }

  /**
   * External physics bridge for Oversteer's Vehicle simulation.
   */
  holdExternal(
    rpm: number,
    throttle: number,
    brake: number,
    speedMs: number,
    slipRatio: number,
    gear: number,
    ignitionOn: boolean,
    cranking: boolean,
    sparkCut: boolean,
    glide: number,
    drifting = false,
    wetness = 0,
    offRoad = false,
  ): void {
    this.holdRpm = true
    this.kOpen = lpCoef(120)
    this.kClose = lpCoef(90)
    this.ignition = ignitionOn || cranking
    this.limiting = sparkCut
    this.holdOmega = (Math.max(0, rpm) * TWO_PI) / 60
    this.glideT = glide
    if (glide <= 0) this.omega = this.holdOmega
    this.gasTarget = this.pedal = clampd(throttle, 0, 1)
    this.brakeTarget = this.brake = clampd(brake, 0, 1)
    this.vel = Math.max(0, speedMs)
    this.slip = slipRatio
    this.drifting = drifting
    this.wetness = clampd(wetness, 0, 1)
    this.offRoad = offRoad
    this.gear = gear

    if (cranking && !this.prevExternalCranking) {
      this.cold = 0.35
      this.start()
    } else if (!cranking && this.prevExternalCranking && ignitionOn) {
      this.catchT = 0
      this.starter = Math.min(this.starter, 0.12)
    }
    if (cranking) {
      this.starter = Math.max(this.starter, 0.25)
    }
    this.prevExternalCranking = cranking
  }

  click(strength = 9): void {
    this.clunk = strength
  }

  triggerCrash(intensity: number): void {
    const k = clampd(intensity, 0.1, 1.0)
    this.crashIntensity = Math.max(this.crashIntensity, k)
    this.crashThudEnv = Math.max(this.crashThudEnv, 0.4 + 0.6 * k)
    this.crashCrunchEnv = Math.max(this.crashCrunchEnv, 0.35 + 0.65 * k)
    if (k > 0.35) {
      this.crashGlassEnv = Math.max(this.crashGlassEnv, (k - 0.3) * 1.1)
    }
  }

  setFiring(cylinder: number, on: boolean): void {
    if (cylinder >= 0 && cylinder < this.cyls.length) {
      this.cyls[cylinder].fires = on
    }
  }

  private cranking(): boolean {
    return (
      this.starter > 0 &&
      (!this.kick || this.kickT % EngineSynth.KICK < 0.4)
    )
  }

  private starterFree(): number {
    return 33.75 - 10.5 * this.cold
  }

  // Stereo wind at output rate (48 kHz) — writes to airOutL / airOutR (zero-alloc)
  airflow(mic: number): void {
    if (this.vel <= 0 || this.still <= 0) {
      this.airOutL = 0
      this.airOutR = 0
      return
    }
    const slow = 440 * this.drift[1].lp(this.drift[0].lp(this.airRng.bi()))
    const fast = 175 * this.buffet[1].lp(this.buffet[0].lp(this.airRng.bi()))
    const gust = clampd(1 + 0.087 * slow + 0.032 * fast, 0.55, 1.55)
    const speed = this.vel * (3.6 / 130)
    const v = speed * (0.7 + 0.3 * gust)
    const level = 0.174 * this.still * gust * v * v * ((2 * v) / (1 + v * v))
    const tone =
      (mic === 2 ? 0.74 : mic === 1 ? 0.94 : 1.32) * (0.55 + 0.45 * v)
    const core = this.airRng.bi()
    const g = level * (mic === 2 ? 1.07 : mic === 1 ? 0.42 : 0.8)
    this.airOutL = g * this.airflowEar(this.flow[0], core, tone, mic)
    this.airOutR = g * this.airflowEar(this.flow[1], core, tone, mic)
  }

  get lastAirL(): number {
    return this.airOutL
  }
  get lastAirR(): number {
    return this.airOutR
  }

  private airflowEar(
    a: AirChannel,
    core: number,
    tone: number,
    mic: number,
  ): number {
    const side = this.airRng.bi()
    const motion = clampd(1 + 34 * a.sway.lp(this.airRng.bi()), 0.55, 1.55)
    const x = core + a.split.hp(side - core)
    a.roof.a = (TWO_PI / RATE) * 125 * tone
    a.glass.a = (TWO_PI / RATE) * 410 * tone
    const pressure = a.glass.lp(a.roof.lp(a.cut.hp(x)))
    const ripple = a.edge2.lp(a.edge1.lp(a.high.hp(side)))
    return pressure + 0.1 * (mic === 2 ? 0.45 : 1) * tone * motion * ripple
  }

  step(): void {
    if (!this.holdRpm) {
      this.pedals()
      this.gearbox()
    } else {
      this.want = this.pedal
      this.cutSpark = false
      // When externally driven, approximate wheel speed from vel
      this.wheel = this.vel * (1 + this.slip)
      this.shaftT = this.torqueLP
    }
    this.controls()

    const dTheta = this.omega * DT
    this.thetaDeg += dTheta * (180 / PI)
    if (this.thetaDeg >= this.cycle) this.thetaDeg -= this.cycle

    const gasSpeed = 0.86 + 0.18 * this.heat
    const rasp =
      1 -
      (1 - this.spec.topRasp) *
        smooth01((this.rpm() / this.spec.redline - 0.86) / 0.08)

    for (let i = 0; i < this.headers.length; i++) {
      const h = this.headers[i]
      h.pipe.arrive(gasSpeed, rasp)
      h.U = 0
    }
    for (let b = 0; b < this.banks.length; b++) {
      const pipes = this.banks[b].pipes
      for (let j = 0; j < pipes.length; j++) {
        pipes[j].arrive(gasSpeed, rasp)
      }
    }
    if (this.shapeHiss()) this.advanceHiss(gasSpeed)

    let torque = 0
    let knock = 0
    let runnerFlow = 0
    const twoStroke = this.spec.kind === "two-stroke"
    for (let i = 0; i < this.cyls.length; i++) {
      const c = this.cyls[i]
      if (twoStroke) {
        this.stepTwoStroke(c, dTheta)
      } else {
        this.stepFourStroke(c, dTheta)
      }
      torque += this.cylOut.torque
      knock += this.cylOut.knock
      runnerFlow += this.cylOut.runnerFlow
    }

    if (this.spec.pumpInjector) {
      const tgt =
        (this.starter > 0 && this.startT <= 0) || this.catchT > 0 ? 0.0 : 1.0
      this.running += (tgt - this.running) * DT * 60
    }

    let inSig = this.stepIntake(runnerFlow)
    this.stepExhaust()
    let exL = this.exL
    let exR = this.exR
    if (this.spec.flap) {
      exL = exR = this.flapSound()
    }
    this.stepCrank(torque)
    let mechSig = this.stepMechanical(knock)
    this.road = this.roadSound()
    this.crash = this.crashSound()

    const closing = this.spec.bypassClose > 0
    if (closing) {
      this.growl =
        this.startT >= 0 && this.startT < this.spec.bypassHold
          ? 1
          : this.growl > 0.002
            ? this.growl * (1 - DT / this.spec.bypassClose)
            : 0
    }
    if (this.spec.startBypass > 0 && (this.startT >= 0 || this.growl > 0)) {
      const t = this.startT >= 0 ? this.startT : 5
      const open =
        95 *
        this.spec.startBypass *
        smooth01(t / 0.02) *
        (0.05 + 0.95 * Math.exp(-t / 0.13)) *
        (closing ? this.growl : 1 - smooth01((t - 2) / 3)) *
        (1 - smooth01(this.thrLP / 0.25) * (1 - this.spec.bypassRev))
      for (let i = 0; i < this.banks.length; i++) {
        const b = this.banks[i]
        let x = open * b.skip.run(b.skipHp.hp(b.pipes[0].outF))
        if (closing) {
          b.dull.a =
            this.growl >= 1 ? 1 : 0.02 + 0.3 * this.growl * this.growl
          x = b.dull.lp(x)
        }
        exL += x * b.panL
        exR += x * b.panR
      }
    }

    if (this.spec.reductionStart && this.startT >= 0) {
      const pickup =
        (1 - smooth01((this.startT - 0.35) / 1.4)) *
        (1 - smooth01(this.thrLP / 0.25))
      const cut =
        this.spec.cyl.length >= 8
          ? 0
          : this.spec.cyl.length <= 4
            ? 0.6
            : 0.9
      const flow = 1 - cut * (1 - this.spec.startOpen) * pickup
      const dry = this.kick && !this.boot.fired ? 0.008 : 1
      this.puffing +=
        (dry - this.puffing) * DT * (dry < this.puffing ? 1000 : 150)
      exL *= flow
      exR *= flow
      inSig *= flow
      for (let i = 0; i < 2; i++) {
        this.hissDelta[i] *= flow * (this.kick ? this.puffing : 1)
      }
      if (this.kick) {
        exL *= this.puffing
        exR *= this.puffing
        inSig *= this.puffing
      }
      const shake = this.kick
        ? 0
        : this.spec.caseLevel * this.drive.caseSound(torque, pickup, this.grit)
      mechSig += shake
      this.cranked += shake
    } else {
      this.breath +=
        this.catchT > 0 && this.cranking()
          ? (1 - this.breath) * DT * 5
          : -this.breath * DT * 60
    }

    this.road += (this.inCabin ? 0.5 : 1.8) * this.cranked
    exL *= 1 + 1.5 * this.breath
    exR *= 1 + 1.5 * this.breath
    for (let i = 0; i < 2; i++) this.hissDelta[i] *= 1 + 1.5 * this.breath

    this.hush +=
      ((this.overrun && !this.plain ? 0.82 : 1) - this.hush) *
      DT *
      (this.thrLP > 0.05 ? 30 : 2)
    exL *= this.hush * this.gEx * this.spec.exLevel
    exR *= this.hush * this.gEx * this.spec.exLevel
    inSig = inSig * this.gIn * this.spec.inLevel + this.blowerSound()

    if (this.spec.propeller) {
      const p = this.propSound()
      exL += p
      exR += p
    }

    this.still = clampd(
      this.still + DT * (this.ignition || this.omega > 1 ? 10 : -1),
      0,
      1,
    )
    this.exL = exL * this.still
    this.exR = exR * this.still
    this.intake = inSig * this.still
    this.mech = mechSig * this.still
    this.road *= this.still
    this.wind *= this.still
    for (let i = 0; i < 2; i++) {
      this.hissDelta[i] *= -this.hush * this.gEx * this.spec.exLevel * this.still
    }
    this.hissDelta[2] *= this.still
  }

  private build(): void {
    const spec = this.spec
    const n = spec.cyl.length
    this.cycle =
      spec.kind === "rotary" ? 1080 : spec.kind === "two-stroke" ? 360 : 720
    this.norm = spec.kind === "rotary" ? 720.0 / 1080.0 : 1.0
    this.Vd = (spec.litres * 1e-3) / n
    if (spec.kind === "rotary") this.Vd = (spec.litres * 1e-3) / (n / 3.0)
    this.Vc = this.Vd / (spec.compression - 1)
    const bore = Math.cbrt((4 * this.Vd * spec.boreStroke) / PI)
    this.pistonA = (PI * bore * bore) / 4
    this.crankR = this.Vd / this.pistonA / 2
    this.rodL = this.crankR * 2 * spec.rodRatio
    this.Aex = 0.12 * this.pistonA * spec.breath
    this.Ain = 0.155 * this.pistonA * spec.breath
    const breathers = spec.kind === "rotary" ? n / 3 : n
    this.Athr =
      0.085 *
      this.pistonA *
      breathers *
      spec.breath *
      Math.pow(Math.max(1.0, 4.0 / breathers), 0.7)
    if (spec.kind === "two-stroke") this.Athr *= 1.4
    this.Vpl = spec.plenum * 1e-3

    const cEx = 575
    const rhoEx = 0.4
    const cIn = 345
    const rhoIn = 1.19

    let nb = 0
    for (const c of spec.cyl) nb = Math.max(nb, c.bank + 1)
    this.banks = []
    for (let b = 0; b < nb; b++) {
      this.banks.push({
        pipes: [],
        heads: [],
        tip: new OnePole(),
        edge: new OnePole(),
        n1: new OnePole(),
        n2: new OnePole(),
        air: new OnePole(),
        skipHp: new OnePole(),
        dull: new OnePole(),
        skip: new Biquad(),
        flow: 0,
        fuel: 0,
        popEnv: 0,
        popTail: 0,
        popAmp: 0,
        popRise: 0,
        popTau: 0.002,
        panL: 0.7,
        panR: 0.7,
        pj: 0,
        fIn: 0,
        pulse: new Pulse(),
        travel: new Delay(),
        path: new Delay(),
        flight: 0,
        swirl: new OnePole(),
        distance: 0,
        tipDelta: 0,
      })
    }

    const Sh = (PI * spec.headerDia * spec.headerDia) / 4
    this.cyls = []
    this.headers = []

    for (let i = 0; i < n; i++) {
      const cs = spec.cyl[i]
      const trim = 1 + 0.012 * this.rng.bi()
      const V = this.volume((this.cycle - cs.fireDeg) * this.norm)
      const runner = new Pipe()
      const Sr = 0.28 * this.pistonA * spec.breath
      runner.init(
        spec.runnerLen * (1 + 0.008 * this.rng.bi()),
        Sr,
        cIn,
        rhoIn,
        6500,
        1.0,
        0,
      )
      let h = cs.header
      if (h < 0) h = this.headers.length
      if (h >= this.headers.length) {
        const pipe = new Pipe()
        pipe.init(
          cs.headerLen * (1 + 0.004 * this.rng.bi()),
          Sh,
          cEx * 1.06,
          rhoEx,
          14000,
          0.985,
          spec.steep,
        )
        this.headers.push({ pipe, bank: cs.bank, U: 0, Ulast: 0 })
        this.banks[cs.bank].heads.push(h)
      }
      this.cyls.push({
        fireDeg: cs.fireDeg,
        bank: cs.bank,
        headerLen: cs.headerLen,
        header: h,
        V,
        P: PATM,
        T: 400,
        m: (PATM * V) / (RGAS * 400),
        mf: 0,
        back: 0,
        Q: 0,
        xb: 0,
        burnStart: 0,
        burnDur: 50,
        premixed: 0,
        flash: 5,
        armed: true,
        burning: false,
        fires: true,
        Ux: 0,
        trim,
        Pcc: PATM,
        lastPh: 0,
        runner,
      })
    }

    for (let b = 0; b < nb; b++) {
      const bk = this.banks[b]
      for (const p of spec.exhaust) {
        const pipe = new Pipe()
        pipe.init(
          p.len * (1 + (0.035 * b) / Math.max(1, nb)),
          (PI * p.dia * p.dia) / 4,
          cEx * 0.95,
          rhoEx,
          p.lossHz,
          p.gain,
          spec.steep,
        )
        bk.pipes.push(pipe)
      }
      const rTip = spec.exhaust[spec.exhaust.length - 1].dia / 2
      bk.tip.set(clampd((0.18 * cEx) / rTip, 800, 9000))
      bk.edge.set(1400)
      bk.skipHp.set(750)
      bk.skip.bandpass(750, 1.5, SR)
      bk.n2.set(260)
      bk.air.set(spec.airHz)
      if (spec.stackSpacing > 0) {
        bk.flight = 1 + (b * spec.stackSpacing * SR) / 343
        bk.path.init(bk.flight)
      }
      const pan = nb === 1 ? 0 : ((2.0 * b) / (nb - 1) - 1) * 0.55
      bk.panL = Math.cos(((pan + 1) * PI) / 4)
      bk.panR = Math.sin(((pan + 1) * PI) / 4)
    }

    this.duct.init(spec.ductLen, this.Athr * 1.7, cIn, rhoIn, 7000, 0.97, 0)
    this.ductTip.set(
      clampd((0.18 * cIn) / Math.sqrt((this.Athr * 1.7) / PI), 500, 6000),
    )

    if (!this.plain) {
      this.quietDuct = this.duct.clone()
      this.quietTip = this.ductTip.clone()
      this.inletDelay.init(this.duct.D * 2)
      this.hissLoss = this.duct.lossF.clone()
      this.hissTip = this.ductTip.clone()
      this.hissHeaders = this.headers.map((h) => ({
        pipe: h.pipe.clone(),
        bank: h.bank,
        U: h.U,
        Ulast: h.Ulast,
      }))
      this.hissBanks = this.banks.map((bk) => ({
        ...bk,
        pipes: bk.pipes.map((p) => p.clone()),
        heads: [...bk.heads],
        tip: bk.tip.clone(),
        edge: bk.edge.clone(),
        n1: bk.n1.clone(),
        n2: bk.n2.clone(),
        air: bk.air.clone(),
        skipHp: bk.skipHp.clone(),
        dull: bk.dull.clone(),
        skip: bk.skip.clone(),
        pulse: new Pulse(),
        travel: bk.travel.clone(),
        path: bk.path.clone(),
        swirl: bk.swirl.clone(),
      }))
      for (const b of this.banks) {
        for (const p of b.pipes) b.distance += p.D
        b.travel.init(b.distance * 1.5)
        b.swirl.set(1600)
      }
    }

    this.exDull = this.inDull = lpCoef(1200)
    this.exBright = lpCoef(3200)
    this.inBright = lpCoef(3500)

    for (let i = 0; i < 3; i++) {
      this.res[i].bandpass(spec.block[i], i === 0 ? 2.2 : 3.0, SR)
    }
    if (spec.pumpInjector) {
      this.head.bandpass(690, 1.1, SR)
      this.needle.bandpass(2150, 1.4, SR)
    }
    this.grit.s =
      (this.grit.s ^ Math.floor(spec.redline * 977 + spec.litres * 1e5)) >>> 0
    this.kick = spec.reductionStart && spec.kind === "two-stroke"
    if (spec.starterDull > 0) this.dullLp.set(spec.starterDull)

    this.basket[0].bandpass(1450, 9, SR)
    this.basket[1].bandpass(2350, 12, SR)
    this.basket[2].bandpass(3600, 14, SR)
    this.links[0].bandpass(1.4 * spec.block[0], 1.2, SR)
    this.links[1].bandpass(1.2 * spec.block[1], 1.2, SR)

    this.tickLp.set(5500)
    this.knockHp.set(700)
    this.mechLp.set(9000)
    this.ringLp1.set(1000)
    this.ringLp2.set(1000)

    this.kOpen = lpCoef(25)
    this.kClose = lpCoef(spec.shiftTime < 0.1 ? 18 : 11)
    this.bovLp.set(5200)
    this.bovHp.set(900)
    this.propLp.set(700)
    this.propHp.set(60)
    this.whLp.set(9000)

    for (const f of this.drift) f.set(0.48, RATE)
    for (const f of this.buffet) f.set(3, RATE)
    for (const a of this.flow) {
      a.split.set(490, RATE)
      a.cut.set(38, RATE)
      a.sway.set(1.6, RATE)
      a.high.set(350, RATE)
      a.edge1.set(710, RATE)
      a.edge2.set(1500, RATE)
    }

    this.roadLp.set(260)
    this.windLp.set(900)
    this.windHp.set(250)
    this.scrubLp.set(2600)
    this.sway.set(2.5)
    this.soft.set(2600)
    this.wet.set(3500)
    this.cheeks.bandpass(250, 1.1, SR)
    this.sq1.bandpass(820, 11, SR)
    this.sq2.bandpass(1290, 9, SR)
    this.sq3.bandpass(2150, 10, SR)
    this.treadBp.bandpass(310, 2.2, SR)
    this.sqWarble.set(22)
    this.gravelBp.bandpass(135, 1.3, SR)
    this.sprayBp.bandpass(2200, 1.1, SR)

    this.crashThudBp.bandpass(68, 1.4, SR)
    this.crashMetal1.bandpass(240, 3.2, SR)
    this.crashMetal2.bandpass(540, 3.8, SR)
    this.crashMetal3.bandpass(1180, 4.5, SR)
    this.crashGlassBp.bandpass(4200, 2.5, SR)

    const perCycle = spec.kind === "two-stroke" ? 2 : 1
    const shown = spec.litres * (spec.kind === "rotary" ? 2 : 1)
    this.peakTorque =
      95 * shown * (spec.flap ? 2 : 1) * (1 + 0.8 * spec.boostBar)
    this.exFlowRef =
      ((shown * 1e-3 * perCycle * 1.1 * spec.redline) / 120) * 0.42
    this.rushRef = (this.exFlowRef / 0.42) * 0.7 * (1 + spec.boostBar)
    this.calm = this.plain ? 1 : 0.2
    this.gTop = (spec.redline * TWO_PI) / 60 / (spec.vmax / 3.6)
  }

  private calibrateLevels(): void {
    const t = new EngineSynth(this.spec, false)
    t.ignition = true
    t.holdRpm = true
    t.gasTarget = t.pedal = 1
    t.heat = 1
    t.turbo = 1
    t.cold = 0
    t.omega = (this.spec.redline * 0.7 * TWO_PI) / 60
    t.holdOmega = t.omega

    let e = 0
    let i = 0
    let m = 0
    let k = 0
    const hL = new OnePole()
    const hR = new OnePole()
    const hI = new OnePole()
    hL.set(35)
    hR.set(35)
    hI.set(35)

    const warm = Math.floor(SR * 0.45)
    const total = Math.floor(SR * 0.85)
    t.spec = {
      ...t.spec,
      exLevel: 1,
      inLevel: 1,
      mechLevel: 1,
      intakeHiss: 1,
    }
    t.muteExtras = true

    for (let s = 0; s < total; s++) {
      t.step()
      const a = hL.hp(t.exL)
      const b = hR.hp(t.exR)
      const c = hI.hp(t.intake)
      const d = t.mech
      if (s > warm) {
        e += a * a + b * b
        i += c * c
        m += d * d
        k++
      }
    }

    this.gEx = 1 / Math.sqrt(e / k + 1e-12)
    this.gIn = 1 / Math.sqrt(i / k + 1e-12)
    this.gMech = 1 / Math.sqrt(m / k + 1e-12)

    const more = Math.floor(SR * 0.4)
    let pull = 0
    t.omega = (this.spec.redline * 0.97 * TWO_PI) / 60
    t.holdOmega = t.omega
    for (let s = 0; s < more; s++) {
      t.step()
      if (s >= more / 2) pull += t.torqueLP / (more - more / 2)
    }
    const top = (0.97 * this.spec.vmax) / 3.6
    this.dragK =
      Math.max(
        0.2 * this.peakTorque * this.gTop,
        pull * 0.94 * this.gTop - 0.12 * this.spec.mass,
      ) /
      (top * top)
  }

  private volume(deg: number): number {
    const a = (deg * PI) / 180
    if (this.spec.kind === "rotary") {
      return this.Vc + this.Vd * 0.5 * (1 - Math.cos(a))
    }
    const s = this.crankR * Math.sin(a)
    return (
      this.Vc +
      this.pistonA *
        (this.crankR +
          this.rodL -
          this.crankR * Math.cos(a) -
          Math.sqrt(this.rodL * this.rodL - s * s))
    )
  }

  private opening(ph: number, open: number, close: number): number {
    const u = (ph - open) / (close - open)
    if (u <= 0 || u >= 1) return 0
    const s = Math.sin(PI * u)
    return this.spec.kind === "four-stroke"
      ? s * s * (1.35 - 0.35 * s * s)
      : Math.sqrt(s)
  }

  private static travel(
    now: number,
    to: number,
    secondsUp: number,
    secondsDown: number,
  ): number {
    return now + clampd(to - now, -DT / secondsDown, DT / secondsUp)
  }

  private pedals(): void {
    this.pedal = EngineSynth.travel(
      this.pedal,
      this.gasTarget,
      this.spec.pedalTime,
      this.spec.pedalTime * 0.55,
    )
    this.brake = EngineSynth.travel(this.brake, this.brakeTarget, 0.25, 0.12)
    this.clutchPedal = EngineSynth.travel(
      this.clutchPedal,
      this.clutchTarget,
      0.09,
      0.11,
    )
  }

  private gearbox(): void {
    this.alpha += ((this.omega - this.lastOmega) / DT - this.alpha) * DT * 70
    this.lastOmega = this.omega
    this.want = this.pedal
    this.cutSpark = false
    this.bite = EngineSynth.travel(this.bite, 1, 0.12, 0.045)
  }

  private warmUp(): void {
    if (this.coolT > 0 && this.omega < 1 && (this.coolT -= DT) <= 0) {
      this.cold = 1
      this.start()
    }
    this.cold +=
      this.ignition && this.catchT <= 0
        ? (-this.cold * DT) / 3.5
        : ((1 - this.cold) * DT) / 60
    const room = clampd((this.spec.redline / this.spec.idle - 2) / 7, 0.2, 1)
    this.catching = this.goal = 1
    if (this.holdRpm) return
    this.goal += 0.25 * room * this.cold
    if (this.startT < 0) return
    if (this.catchT <= 0) this.startT += DT
    if (this.spec.reductionStart) {
      this.catching = 0.85 + 0.15 * smooth01(this.startT / 0.14)
      this.goal +=
        (0.18 + this.spec.startFlare * Math.max(this.cold, 0.6)) *
        Math.exp(-Math.max(0, this.startT - 0.28) / 0.55)
      this.goal +=
        ((1 - smooth01((this.startT - 3) / 2)) *
          this.spec.startFast *
          this.drive.initialCold) /
        this.spec.idle
      if (this.startT > 5) this.startT = -1
      return
    }
    const rise = 0.2
    const t = this.startT - rise - 0.25
    this.catching = smooth01(this.startT / rise)
    this.goal +=
      (0.45 + 0.95 * this.cold) * room * (t > 0 ? Math.exp(-t / 0.8) : 1)
    this.goal = 0.8 + (this.goal - 0.8) * this.catching
    if (this.startT > 5) this.startT = -1
  }

  private controls(): void {
    this.warmUp()
    const r = this.rpm()
    const red = this.spec.redline
    this.thrLP += (this.want > this.thrLP ? this.kOpen : this.kClose) * (this.want - this.thrLP)

    const err = clampd((this.spec.idle * this.goal - r) / this.spec.idle, -1, 1)
    this.rateLP += ((r - this.lastRpm) / (DT * this.spec.idle) - this.rateLP) * DT * 12
    this.lastRpm = r

    if (
      this.ignition &&
      !this.holdRpm &&
      r < this.spec.idle * 2.2 &&
      (this.thrLP < 0.03 || (this.spec.diesel && r < this.spec.idle)) &&
      this.catchT <= 0 &&
      !(this.gear > 0 && this.locked) &&
      !(this.spec.diesel && this.idleTrim + 0.3 * err <= 0)
    ) {
      this.idleTrim = clampd(
        this.idleTrim +
          clampd(err, -0.3, 0.4) *
            DT *
            (this.startT >= 0 ? 3 : 1) *
            (this.spec.diesel ? 0.35 : 0.014),
        0.0005,
        this.spec.diesel ? 0.45 : 0.08,
      )
    }

    if (this.starter > 0) this.firstFuel = this.spec.diesel && !this.plain
    if (this.firstFuel && r > this.spec.idle * 0.97) {
      this.firstFuel = false
      this.idleTrim = Math.max(this.idleTrim, 0.16)
    }

    if (this.spec.diesel) {
      this.thr = clampd(
        Math.max(this.thrLP, clampd(this.idleTrim + 0.3 * err, 0, 0.5)),
        0,
        1,
      )
      this.idleAir = 0
    } else {
      this.thr = clampd(this.thrLP, 0, 1)
      this.idleAir = clampd(
        this.idleTrim + 0.012 * err - 0.002 * this.rateLP,
        0,
        0.12,
      )
    }
    if (this.firstFuel) {
      this.thr = Math.max(
        this.thr,
        clampd(1.3 - (1.17 * r) / this.spec.idle, 0.16, 0.7),
      )
    }
    this.idleSpark =
      (r < this.spec.idle * 1.5 || this.settling) && this.thr < 0.05
        ? clampd(1 + 2.5 * err, this.startT >= 0 ? 0.15 : 0.45, 1.25)
        : 1
    this.plate = this.ignition ? Math.min(1.0, this.plate + DT / 0.15) : 0
    this.thr *= this.plate
    this.idleAir *= this.plate

    if (this.spec.reductionStart && this.startT >= 0) {
      const opening = smooth01(this.startT / 0.5)
      const bypass = this.spec.cyl.length >= 8 ? 0.006 : 0.0016
      this.idleAir = bypass * (1 - opening) + this.idleAir * opening
    }

    const lim = this.launchHold
      ? this.spec.idle + 0.42 * (red - this.spec.idle)
      : red
    if (this.limiting) {
      this.limitHold -= DT
      if (!this.holdRpm && this.limitHold <= 0 && r < lim * 0.978) {
        this.limiting = false
      }
    } else if (r > lim && !this.holdRpm) {
      this.limiting = true
      this.limitHold = 0.012
    }

    this.settling =
      this.starter > 0 ||
      this.catchT > 0 ||
      (this.settling &&
        this.want < 0.02 &&
        (this.warm < 1 || r > this.spec.idle * 1.5))
    this.overrun =
      !this.settling &&
      this.want < 0.02 &&
      this.thrLP < 0.08 &&
      !this.spec.diesel &&
      r > this.spec.idle * (this.overrun ? 1.5 : 2.0)
    this.fuelCut = clampd(
      this.fuelCut +
        DT * (this.overrun ? 7.0 : this.want > 0.02 ? -40.0 : -4.0),
      0,
      1,
    )
    this.coasting = this.plain
      ? 0
      : this.overrun || this.fuelCut > 0
        ? this.coasting + DT
        : 0

    if (this.spec.reductionStart && this.catchT > 0 && !this.kick) {
      const need =
        this.spec.coldTurns > 0
          ? this.spec.coldTurns
          : 1.5 - 0.7 * this.drive.compact
      if (
        !this.ignition ||
        this.drive.turns >=
          Math.min(1.05, need) + Math.max(0, need - 1.05) * this.cold ||
        this.kickT > 2
      ) {
        this.catchT = 0
      }
    } else if (this.catchT > 0) {
      this.catchT -= DT
    }

    this.spark =
      this.ignition && !this.cutSpark && !this.limiting && this.catchT <= 0

    if (this.starter > 0) {
      this.starter -= DT
      this.kickT += DT
      const held =
        this.spec.reductionStart && this.startT <= this.lightHold()
      if (
        r > this.spec.idle * (this.drive.bike ? 1.0 : 0.7) &&
        this.catchT <= 0 &&
        !held
      ) {
        this.starter = 0
      }
    } else if (this.ignition && !this.holdRpm && r < this.spec.idle * 0.35) {
      if (this.stallMode && !this.automatic) this.ignition = false
      else this.starter = 2.0
    }

    if (this.spec.blown === "turbo") {
      const drive = clampd(this.exFlow / this.exFlowRef, 0, 1.6)
      const target = Math.min(
        1.0,
        Math.pow(drive, 0.8) * (0.25 + 0.75 * this.thr),
      )
      const tau = (target > this.turbo ? 0.55 : 0.85) * this.spec.spool
      this.turbo += ((target - this.turbo) * DT) / tau
      this.boost = this.spec.boostBar * 1e5 * this.turbo * this.turbo
      if (
        this.lastThr - this.thrLP > 0.35 &&
        this.boost > 0.22e5 &&
        this.bovT <= 0 &&
        this.spec.bov !== "none"
      ) {
        this.bovT = this.spec.bov === "blow-off" ? 0.55 : 0.95
        this.bovAmp = clampd(this.boost / (this.spec.boostBar * 1e5), 0, 1)
        this.bovPhase = 0
      }
      if (this.spec.bov === "blow-off" && this.bovT > 0.52) {
        this.turbo -= (this.turbo * DT) / 0.135
      }
      this.lastThr += (this.thrLP - this.lastThr) * DT * 9
    } else if (this.spec.blown === "roots") {
      this.boost =
        this.spec.boostBar *
        1e5 *
        smooth01(this.thr * 1.3) *
        clampd((r / red) * 1.8, 0, 1)
    }

    const load = clampd(this.exFlow / this.exFlowRef, 0, 1)
    this.heat += (load - this.heat) * DT * 1.2
  }

  private armCombustion(c: Cylinder): void {
    const n = clampd(this.rpm() / this.spec.redline, 0, 1)
    const fresh = clampd(c.mf / Math.max(c.m, 1e-9), 0, 1)
    const residual = 1 - fresh
    const fuelMix = 2.55e6
    let eff = 1
    let late = 0
    c.burning = false

    if (this.spec.diesel) {
      if (!this.ignition || this.limiting || this.catchT > 0 || !c.fires) return
      const full = c.mf * 1.75e6
      c.Q =
        full *
        Math.min(1.0, this.thr) *
        (1 + this.spec.burnVar * this.rng.gauss()) *
        c.trim
      if (this.rpm() > this.spec.redline * 0.97) {
        c.Q *= clampd(
          (this.spec.redline * 1.03 - this.rpm()) / (this.spec.redline * 0.06),
          0,
          1,
        )
      }
      this.ignitionDelay(
        c,
        n,
        clampd(c.Q / Math.max(full, 1e-9), 0.001, 1),
      )
      c.burning = c.Q > 0
      c.xb = 0
      c.mf *= 1 - 0.9 * clampd(c.Q / Math.max(full, 1e-9), 0, 1)
      return
    }

    const dil = clampd((residual - 0.16) / 0.4, 0, 1)
    const steady = 1 - 0.65 * clampd(this.pPlenum / PATM, 0, 1)
    const luck = clampd(this.rng.gauss(), -2.5, 2.5)
    const least = this.plain
      ? 0
      : (1 - this.loose) *
        (1 - (1 - this.spec.topVar) * smooth01((n - 0.15) / 0.35))
    const vary = this.spec.kind === "rotary" ? 0 : 0.14 * least
    eff =
      1 -
      0.45 * dil +
      (Math.max(vary, this.spec.burnVar * steady * 1.4) +
        0.16 * dil +
        0.1 * this.cold) *
        luck
    let cough = false
    const fire =
      this.spark &&
      !(this.rng.uni() < (dil - 0.62) * 0.9) &&
      !(this.rng.uni() < this.tcCut * 0.5) &&
      !(cough =
        this.startT >= 0 &&
        this.rng.uni() < 0.55 * (1 - this.catching) + 0.05 * this.cold)

    if (fire && this.fuelCut > 0) {
      const crackle =
        this.spec.crackle *
        Math.max(0, 1 - this.coasting) *
        (1 - smooth01(this.brake / 0.5) * (1 - this.spec.brakeCrackle))
      if (this.rng.uni() < crackle * 0.45 * this.fuelCut) {
        late = 48 + 25 * this.rng.uni()
        eff *= 0.95
      } else if (this.rng.uni() < this.fuelCut) {
        this.banks[c.bank].fuel += c.mf * crackle * 0.6
        return
      }
    }

    if (!fire || !c.fires) {
      if (
        this.startT < 0 ||
        (this.startT > 0 && this.thrLP > 0.05 && !cough)
      ) {
        this.banks[c.bank].fuel += c.mf * (0.25 + this.spec.crackle)
      }
      return
    }

    c.Q = c.mf * fuelMix * clampd(eff, 0.1, 1.25) * c.trim * this.idleSpark
    if (this.spec.reductionStart && this.startT >= 0) {
      const first =
        this.spec.cyl.length >= 8 || this.spec.mass < 450
          ? 1.0
          : 0.5 + 0.5 * this.spec.startOpen
      c.Q *= first + (1 - first) * smooth01(this.startT / 0.3)
    }
    let adv = 9 + 17 * n + 6 * (1 - clampd(this.pPlenum / PATM, 0, 1)) - 6 * dil
    if (this.spec.boostBar > 0) adv -= (5 * this.boost) / (this.spec.boostBar * 1e5)
    c.burnStart = -adv + late - 7 * least * luck
    c.burnDur =
      this.spec.burnDur *
      (1 + 0.55 * dil) *
      (1 + 0.08 * steady * this.rng.gauss())
    c.burning = true
    c.xb = 0
    c.mf *= 0.02
  }

  private ignitionDelay(c: Cylinder, n: number, load: number): void {
    const inject = -13 - 17 * n
    const V = this.volume(inject + 3)
    const squeeze = Math.pow(c.V / V, GAM)
    const bar = (c.P * squeeze) / 1e5
    const T = (c.T * squeeze * V) / c.V
    const degPerMs = this.rpm() * 6e-3
    const ms =
      clampd(
        3.45 * Math.exp(2100 / T) * Math.pow(bar, -1.02),
        0.15,
        2.5,
      ) *
      (1 + 0.1 * this.rng.gauss())
    const wait = Math.min(ms * degPerMs, 30.0)
    c.burnStart = inject + wait
    c.premixed = Math.min(
      0.8,
      (0.22 * Math.tanh((0.028 * wait) / 0.22)) / load,
    )
    c.flash = 0.35 * degPerMs + 1.5
    c.burnDur = 40 + 30 * load
  }

  private burnHeat(c: Cylinder, ph: number): number {
    if (!c.burning || ph < c.burnStart) return 0
    const u = (ph - c.burnStart) / c.burnDur
    let x: number
    if (u >= 1) {
      x = 1
      c.burning = false
    } else {
      x = 1 - Math.exp(-6 * u * u * u)
      if (this.spec.diesel) {
        const p = clampd((ph - c.burnStart) / c.flash, 0, 1)
        x =
          c.premixed * p * p * (3 - 2 * p) +
          (1 - c.premixed) * (1 - Math.exp(-4.6 * u * Math.sqrt(u)))
      }
    }
    const dq = c.Q * Math.max(0, x - c.xb)
    c.xb = Math.max(c.xb, x)
    return dq
  }

  private compress(
    c: Cylinder,
    Vn: number,
    ph: number,
    dTheta: number,
    under: number,
  ): void {
    const P0 = c.P
    const r = (Vn - c.V) / Vn
    c.P *= 1 - GAM * r + 0.5 * GAM * (GAM - 1) * r * r
    let dq = this.burnHeat(c, ph)
    c.T = (c.P * Vn) / (c.m * RGAS)
    const hA =
      1500 * this.pistonA * (0.25 + c.P * 4e-7) * (0.4 + this.omega * 2.2e-3)
    dq -= hA * (c.T - 460) * DT * 2.2 * this.spec.walls
    c.P += ((GAM - 1) * dq) / Vn
    if (c.P < 3000) c.P = 3000
    this.compTorque =
      dTheta > 1e-7 ? ((0.5 * (P0 + c.P) - under) * (Vn - c.V)) / dTheta : 0
    this.compKnock = c.P - P0
    c.V = Vn
  }

  private advanceHiss(speed: number): void {
    this.suction = 0
    this.hissDepth +=
      (0.32 + 0.68 * smooth01(this.thr / 0.18) - this.hissDepth) * DT * 20
    const coast = this.want < 0.02 && this.rpm() > 1.45 * this.spec.idle
    const active =
      this.ignition &&
      this.startT < 0 &&
      this.starter <= 0 &&
      this.catchT <= 0 &&
      !coast &&
      !this.overrun &&
      this.coasting === 0
    this.hissBlend = clampd(
      this.hissBlend + DT * (active ? 15 : -200),
      0,
      1,
    )

    for (let i = 0; i < this.headers.length; i++) {
      this.hissHeaders[i].pipe.receive(speed, this.headers[i].pipe.shF)
      this.hissHeaders[i].U = 0
    }
    for (let i = 0; i < this.banks.length; i++) {
      const pipes = this.banks[i].pipes
      const hissPipes = this.hissBanks[i].pipes
      for (let j = 0; j < pipes.length; j++) {
        hissPipes[j].receive(speed, pipes[j].shF)
      }
    }
  }

  private exhaustFlow(c: Cylinder, A: number): void {
    const h = this.headers[c.header]
    if (A <= 1e-9) {
      c.Ux = 0
      return
    }
    const Pp = PATM + 2 * h.pipe.outB + h.pipe.Z * (h.Ulast - c.Ux)
    const md = valveFlow(c.P, c.T, c.V, Pp, 850, h.pipe.Z, A)
    let Up = lastValveUPipe
    this.moveMass(c, md, 850, 0)
    const dry = Up
    Up *= 1 + 0.04 * this.rush * this.spec.exNoise * this.rng.bi()
    if (this.shapeHiss()) {
      const burst = smooth01((c.P - Pp) / PATM)
      this.hissHeaders[c.header].U +=
        0.32 * this.hissDepth * (1 - 0.36 * burst) * (Up - dry)
    }
    c.Ux = Up
    h.U += Up
    this.exFlow += Math.max(0, md) * DT * 6
  }

  private moveMass(
    c: Cylinder,
    md: number,
    Tin: number,
    fresh: number,
  ): void {
    const dm = md * DT
    if (dm >= 0) {
      const f = Math.min(0.5, dm / c.m)
      c.P -= (GAM * RGAS * c.T * dm) / c.V
      const lost = this.spec.kind === "two-stroke" ? 0.3 : 1.0
      c.m *= 1 - f
      c.mf = Math.min(c.mf * (1 - f * lost), c.m * 0.97)
    } else {
      c.P -= (GAM * RGAS * Tin * dm) / c.V
      c.m -= dm
      c.mf -= dm * fresh
    }
    c.P = Math.max(c.P, 3000.0)
    c.T = (c.P * c.V) / (c.m * RGAS)
  }

  private readonly cylOut = { torque: 0, knock: 0, runnerFlow: 0 }

  private stepFourStroke(c: Cylinder, dTheta: number): void {
    let sh = this.thetaDeg - c.fireDeg
    if (sh < 0) sh += this.cycle
    const a = sh * this.norm
    const ph = a > 360 ? a - 720 : a
    if (c.lastPh < -75 && ph >= -75) this.armCombustion(c)
    if (this.spec.pumpInjector && this.running > 0 && !this.muteExtras) {
      if (c.lastPh < -14 && ph >= -14) {
        this.cam += this.running * c.trim * (0.8 + 0.3 * this.camNoise.bi())
      }
      if (c.lastPh < 8 && ph >= 8 && c.Q > 0 && c.burning) {
        this.seat +=
          this.running *
          (0.6 + 0.8 * this.thr) *
          (1 + 0.25 * this.camNoise.bi())
      }
    }
    this.valveTicks(c, a)
    c.lastPh = ph

    this.compress(c, this.volume(a), ph, dTheta, PATM)
    this.exhaustFlow(c, this.Aex * this.opening(a, this.spec.evo, this.spec.evc))

    c.runner.arrive(1.0)
    let Up = 0
    const Aiv = this.Ain * this.opening(a, this.spec.ivo, this.spec.ivc)
    if (Aiv > 1e-9) {
      const Pp = PATM + 2 * c.runner.outB
      const md = valveFlow(c.P, c.T, c.V, Pp, 315, c.runner.Z, Aiv)
      Up = lastValveUPipe
      this.intakeMass(c, md)
    }
    const runnerFlow = this.finishRunner(c, Up)
    this.cylOut.torque = this.compTorque
    this.cylOut.knock = this.compKnock
    this.cylOut.runnerFlow = runnerFlow
  }

  private intakeMass(c: Cylinder, md: number): void {
    if (md >= 0) {
      c.back += md * DT * (1 - c.mf / c.m)
      this.moveMass(c, md, 315, 1)
    } else {
      const burnt = Math.min(c.back, -md * DT)
      c.back -= burnt
      const denom = Math.max(1e-12, -md * DT)
      this.moveMass(
        c,
        md,
        315 + (250 * burnt) / denom,
        1 - burnt / denom,
      )
    }
  }

  private finishRunner(c: Cylinder, Up: number): number {
    if (this.shapeHiss()) {
      const draw = Math.max(0, -Up)
      this.suction +=
        this.cyls.length > 4 ? draw * draw * draw : draw
    }
    const plen = this.pPlenum - PATM
    const inF = c.runner.outB + c.runner.Z * Up
    let inB = plen - c.runner.outF
    const push = c.runner.outF - inB
    if (this.spec.runnerLoss > 0 && push > 0) {
      const Z = c.runner.Z
      const k =
        (0.595 * this.spec.runnerLoss) / (c.runner.S * c.runner.S)
      inB =
        c.runner.outF -
        (Z * (Math.sqrt(Z * Z + 4 * k * push) - Z)) / (2 * k)
    }
    const runnerFlow = (c.runner.outF - inB) * c.runner.Y
    c.runner.send(inF, inB)
    return runnerFlow
  }

  private stepTwoStroke(c: Cylinder, dTheta: number): void {
    let a = this.thetaDeg - c.fireDeg
    if (a < 0) a += 360
    const ph = a > 180 ? a - 360 : a
    if (c.lastPh < -75 && ph >= -75) this.armCombustion(c)
    c.lastPh = ph

    const Vn = this.volume(a)
    const Vcc = 2.5 * this.Vd - (Vn - this.Vc)
    const VccOld = 2.5 * this.Vd - (c.V - this.Vc)
    c.Pcc *= Math.pow(VccOld / Vcc, 1.35)
    if (this.kick && this.omega < 1) c.P += (PATM - c.P) * DT * 6
    this.compress(c, Vn, ph, dTheta, c.Pcc)
    if (this.spec.reductionStart && c.burning && c.xb > 0) {
      this.boot.fired = true
    }
    this.exhaustFlow(
      c,
      this.Aex * 2.3 * this.opening(a, this.spec.evo, 360 - this.spec.evo),
    )

    const At =
      this.Ain * 1.9 * this.opening(a, this.spec.ivo, 360 - this.spec.ivo)
    if (At > 1e-9) {
      const md = valveFlow(
        c.P,
        c.T,
        c.V,
        c.Pcc,
        330,
        (GAM * c.Pcc * DT) / Vcc,
        At,
      )
      this.intakeMass(c, md)
      c.Pcc += (GAM * RGAS * 330 * md * DT) / Vcc
    }

    c.runner.arrive(1.0)
    let Up = 0
    const Pp = PATM + 2 * c.runner.outB
    if (Pp > c.Pcc) {
      const md = valveFlow(
        c.Pcc,
        330,
        Vcc,
        Pp,
        305,
        c.runner.Z,
        this.Ain * 1.1,
      )
      Up = lastValveUPipe
      c.Pcc -= (GAM * RGAS * 305 * md * DT) / Vcc
    }
    const runnerFlow = this.finishRunner(c, Up)
    this.cylOut.torque = this.compTorque
    this.cylOut.knock = this.compKnock
    this.cylOut.runnerFlow = runnerFlow
  }

  private pickupHiss(): number {
    return 1 - (1 - this.spec.startHiss) * this.hushed
  }

  private stepIntake(runnerFlow: number): number {
    this.duct.arrive(1.0)
    const open = this.spec.diesel
      ? 1.0
      : Math.min(1.0, 0.0004 + this.idleAir + Math.pow(this.thr, 1.7))
    const plenum = this.pPlenum
    const md = valveFlow(
      this.pPlenum,
      320,
      this.Vpl,
      PATM + this.boost + 2 * this.duct.outB,
      310,
      this.duct.Z,
      this.Athr * open,
    )
    const Ud = lastValveUPipe
    const Pup = md >= 0 ? this.pPlenum : PATM + this.boost + 2 * this.duct.outB
    this.pPlenum +=
      ((1.4 * DT) / this.Vpl) *
      (runnerFlow * this.pPlenum -
        (md / Math.max(1e-3, Pup)) * RGAS * 312 * Pup)
    if (this.omega < 5) this.pPlenum += (PATM - this.pPlenum) * DT * 3
    this.pPlenum = clampd(this.pPlenum, 0.12 * PATM, 6 * PATM)
    this.throttleFlow += 0.02 * (-md - this.throttleFlow)

    this.inNoise.a = this.inDull + (this.inBright - this.inDull) * this.rush
    const hiss =
      this.inNoise.lp(this.rng.bi()) *
      Math.abs(Ud) *
      this.duct.Z *
      0.05 *
      this.rush *
      this.spec.intakeHiss *
      this.pickupHiss()
    const back = -this.ductTip.lp(this.duct.outF) * 0.96
    const inside =
      this.muteExtras || this.plain ? 0 : this.ease * (1 - this.loose)
    const inSig = this.duct.outF + back + hiss * (1 - inside)
    this.duct.send(this.duct.outB + this.duct.Z * Ud + hiss * inside, back)
    if (!this.shapeHiss()) return inSig

    this.quietDuct.arrive(1.0)
    valveFlow(
      plenum,
      320,
      this.Vpl,
      PATM + this.boost + 2 * this.quietDuct.outB,
      310,
      this.duct.Z,
      this.Athr * open,
    )
    const quietFlow = lastValveUPipe
    const reflected = -this.quietTip.lp(this.quietDuct.outF) * 0.96
    const clean = this.quietDuct.outF + reflected
    this.quietDuct.send(
      this.quietDuct.outB + this.duct.Z * quietFlow,
      reflected,
    )

    const pulse = this.inletPulse.relative(this.suction, 1e-12, 2)
    const draw =
      Math.max(0, -quietFlow) + 0.32 * Math.max(0, quietFlow)
    const source =
      this.inNoise.z *
      draw *
      this.duct.Z *
      0.05 *
      this.rush *
      this.spec.intakeHiss *
      this.pickupHiss()
    const wave =
      this.hissLoss.lp(this.inletDelay.read(this.duct.D)) * this.duct.g
    this.inletDelay.write(source * (1 + 0.16 * (pulse - 1)))
    const low = this.hissTip.lp(wave)
    const target = 0.33 * (inSig - clean) + 0.2 * (wave - low + 0.075 * low)
    this.hissDelta[2] =
      this.hissDepth *
      (target - (inSig - clean)) *
      this.gIn *
      this.spec.inLevel
    return inSig
  }

  private stepExhaust(): void {
    this.exL = 0
    this.exR = 0
    this.exFlow -= this.exFlow * DT * 6

    const activeCrank = this.starter > 0 || this.catchT > 0
    this.fresh =
      this.plain || this.spec.diesel
        ? 0
        : activeCrank
          ? 1
          : Math.max(0, this.fresh - DT / 1.5)
    this.hushed =
      this.plain || this.spec.diesel
        ? 0
        : activeCrank
          ? 1
          : Math.max(0, this.hushed - DT / this.spec.hissBack)
    const pull = clampd(this.exFlow / this.rushRef, 0, 1)
    const load =
      this.inCabin || this.plain || this.spec.pumpInjector
        ? 1
        : Math.max(pull, this.fresh)
    if (!this.plain) {
      this.loose +=
        ((this.spec.bare * clampd(2 * pull - 1, 0, 1) - this.loose) * DT) / 0.4
    }
    this.ease = this.plain
      ? 0
      : !this.spec.diesel
        ? 1 - this.fresh
        : this.inCabin
          ? 0
          : clampd(this.vel / 5, 0, 1) * clampd(2 - 2 * load, 0, 1)
    this.warm = this.plain
      ? 1
      : activeCrank
        ? 0
        : Math.min(1.0, this.warm + DT / 2)
    const least = 0.35 + 0.25 * this.warm
    this.calm += ((least + (1 - least) * load * load - this.calm) * DT) / 0.15
    this.rush = load + this.ease * (this.calm - load)
    if (this.spec.pumpInjector && !this.muteExtras) {
      this.rush += this.running * (0.09 + 0.59 * pull - this.rush)
    }
    this.air += ((this.catchT > 0 ? 0.3 : 1) - this.air) * DT * 20
    this.rush *= this.air

    const bright = this.exDull + (this.exBright - this.exDull) * this.rush
    const held = (0.12 - 0.064 * this.ease) * (1 - load)
    const burble = 1 + this.ease * (1 - load) * (1 - load)
    const out = this.propagate(
      this.headers,
      this.banks,
      held,
      burble,
      bright,
      load,
      false,
    )
    this.exL = out.l
    this.exR = out.r

    if (this.shapeHiss()) {
      const hOut = this.propagate(
        this.hissHeaders,
        this.hissBanks,
        held,
        burble,
        bright,
        load,
        true,
      )
      this.hissDelta[0] = hOut.l
      this.hissDelta[1] = hOut.r
    }
  }

  private tipNoise(
    b: Bank,
    p: Pipe,
    back: number,
    bright: number,
    load: number,
    inside: number,
  ): number {
    const flow = Math.abs(p.outF - back)
    b.flow += (flow - b.flow) * DT * 6
    const gust = 0.8 * this.spec.puffs * this.ease * (1 - load)
    const puff =
      1 - gust + gust * Math.min(flow / (b.flow + 1e-9), 4.0)
    b.n1.a = bright
    let nz = b.n1.lp(this.rng.bi())
    nz -= b.n2.lp(nz)
    nz *=
      flow * puff * 0.022 * this.rush * this.spec.exNoise * this.pickupHiss()
    nz *= 1 - (1 - this.spec.idleHiss) * this.ease * (1 - load)
    if (!this.shapeHiss()) return nz

    let release = 0
    for (let i = 0; i < b.heads.length; i++) {
      release += Math.max(0, this.headers[b.heads[i]].pipe.outF)
    }
    b.travel.write(release)
    const delay = Math.max(
      1.0,
      (b.distance - inside * p.D) / (0.86 + 0.18 * this.heat),
    )
    const beat = b.pulse.relative(b.travel.read(delay), 1e-6, 2.1)
    const outward = smooth01(
      0.5 + (0.5 * (p.outF - back)) / (b.flow + 1e-6),
    )
    const jet = nz * (0.63 + 0.37 * outward) * (1 + 0.29 * (beat - 1))
    const target = 0.72 * jet + 0.28 * b.swirl.lp(jet)
    b.tipDelta = this.hissDepth * (nz - 0.69 * target)
    return nz
  }

  private readonly propOut = { l: 0, r: 0 }

  private propagate(
    heads: Header[],
    outlets: Bank[],
    held: number,
    burble: number,
    bright: number,
    load: number,
    noiseOnly: boolean,
  ): { l: number; r: number } {
    let exL = 0
    let exR = 0
    for (let i = 0; i < outlets.length; i++) {
      const b = outlets[i]
      const p0 = b.pipes[0]
      let num = p0.Y * p0.outB
      let den = p0.Y
      for (let j = 0; j < b.heads.length; j++) {
        const H = heads[b.heads[j]]
        num += H.pipe.Y * H.pipe.outF
        den += H.pipe.Y
      }
      b.pj = (2 * num + (noiseOnly ? 0 : this.afterfire(b))) / den
    }

    const np = outlets[0].pipes.length
    for (let i = 0; i < outlets.length; i++) {
      const b = outlets[i]
      for (let j = 0; j < b.heads.length; j++) {
        const H = heads[b.heads[j]]
        H.pipe.send(H.pipe.outB + H.pipe.Z * H.U, b.pj - H.pipe.outF)
        H.Ulast = H.U
      }
      b.fIn = b.pj - b.pipes[0].outB
    }

    for (let k = 0; k < np; k++) {
      if (k + 1 < np) {
        let avg = 0
        for (let i = 0; i < outlets.length; i++) {
          const b = outlets[i]
          const p = b.pipes[k]
          const q = b.pipes[k + 1]
          b.pj = (2 * (p.Y * p.outF + q.Y * q.outB)) / (p.Y + q.Y)
          avg += b.pj
        }
        avg /= outlets.length
        const mix = k === this.spec.crossAfter ? this.spec.crossMix : 0
        for (let i = 0; i < outlets.length; i++) {
          const b = outlets[i]
          const p = b.pipes[k]
          const q = b.pipes[k + 1]
          const pj = b.pj + mix * (avg - b.pj)
          const nextIn = pj - q.outB
          p.send(b.fIn, pj - p.outF)
          b.fIn = nextIn
        }
      } else {
        for (let i = 0; i < outlets.length; i++) {
          const b = outlets[i]
          const p = b.pipes[k]
          const low = b.tip.lp(p.outF)
          const back = -low * 0.88
          let rad =
            (p.outF - low) * burble + (0.12 - held) * this.spec.deep * low
          if (this.spec.idleEdge > 0) {
            const idle =
              this.ease *
              (1 - smooth01((this.rpm() / this.spec.idle - 1.2) / 1.8))
            rad += this.spec.idleEdge * idle * (0.22 * rad + b.edge.hp(rad))
          }
          const inside =
            this.muteExtras || this.plain ? 0 : this.ease * (1 - this.loose)
          const nz = noiseOnly
            ? this.banks[i].tipDelta
            : this.tipNoise(b, p, back, bright, load, inside)
          rad += nz * (1 - inside)
          b.fIn += (nz * inside) / burble
          p.send(b.fIn, back)
          rad = b.air.lp(rad)
          if (b.flight > 0) {
            b.path.write(rad)
            rad = b.path.read(b.flight)
          }
          exL += rad * b.panL
          exR += rad * b.panR
        }
      }
    }
    this.propOut.l = exL
    this.propOut.r = exR
    return this.propOut
  }

  private afterfire(b: Bank): number {
    b.fuel -= b.fuel * DT * (1.6 + 40 * this.spec.catalyst)
    if (b.popEnv < 0.02) {
      const unit = this.Vd * 1.2
      const f = b.fuel / unit
      if (
        f > 0.15 &&
        this.heat > 0.12 &&
        this.rng.uni() <
          DT * Math.min(f, 6.0) * 7.0 * (0.15 + this.spec.crackle)
      ) {
        b.popAmp =
          Math.min(f, 4.0) * (0.25 + this.rng.uni()) * unit * 55000
        b.popEnv = b.popTail = 1
        b.popRise = 0
        b.popTau = 0.001 + 0.0022 * this.rng.uni()
        b.fuel *= 0.35
      }
    }
    if (b.popTail <= 1e-4) return 0
    b.popEnv -= (b.popEnv * DT) / b.popTau
    b.popTail -= (b.popTail * DT) / (b.popTau * 4)
    b.popRise += ((1 - b.popRise) * DT) / 0.00012
    const swell = (b.popEnv - 0.25 * b.popTail) * b.popRise
    return (
      clampd(b.popAmp * 1.25 * swell, -0.25, 0.6) *
      (1 + 0.5 * this.rng.bi()) *
      (0.25 + 0.75 * this.warm) *
      (this.plain || this.spec.kind === "rotary"
        ? 1
        : clampd(this.rpm() / this.spec.idle - 1, 0.3, 1))
    )
  }

  private flapSound(): number {
    const n = clampd(this.rpm() / this.spec.redline, 0, 1)
    this.tank +=
      DT *
      (this.thr > 0.05 ? (0.25 - this.tank) / 3.0 : (1 - this.tank) / 1.2)
    if (this.leak > 0) this.leak -= DT
    else if (this.thr < 0.05 && this.rng.uni() < DT * 0.35) {
      this.leak = 0.05 + 0.15 * this.rng.uni()
    }
    const to =
      Math.sqrt(this.thr) *
        (1.3 + 1.7 * this.tank) *
        (this.spark ? 1 : 0.3) +
      (this.leak > 0 ? 1.25 : 0)
    this.push += ((to - this.push) * DT) / (to > this.push ? 0.02 : 0.25)

    const tune =
      (50 + 45 * n) *
      (0.45 + 0.35 * Math.min(this.push, 3.0)) *
      Math.exp(30 * this.sway.lp(this.rng.bi()))
    const w = TWO_PI * tune
    const open = 0.1 * Math.tanh(25 * Math.max(0, this.flapX))
    const flow = open * Math.sqrt(this.gut)
    this.gut = Math.max(
      0,
      this.gut + DT * (90 * (this.push - this.gut) - 3500 * flow),
    )
    const shut = this.flapX < 0
    this.flapV +=
      DT *
      (w * w * (this.gut - this.grip - this.flapX * (shut ? 4 : 1)) -
        w * (shut ? 1.6 : 0.25) * this.flapV)
    this.flapX += DT * this.flapV
    if (!shut && this.flapX < 0) {
      this.grip =
        1 +
        0.22 *
          this.rng.uni() *
          (this.rng.uni() < 0.12 * (1.6 - this.tank) ? 2 : 1)
    }

    const jet = flow * (1 + 0.1 * this.wet.lp(this.rng.bi()))
    const y = this.soft.lp(((jet - this.flowWas) * SR) / 2000)
    this.flowWas = jet
    return y + 0.7 * this.cheeks.run(y)
  }

  private ratio(g: number): number {
    if (g <= 0) return 0
    if (this.spec.gears === 1) return this.gTop
    const u = (this.spec.gears - g) / (this.spec.gears - 1)
    return this.gTop * Math.pow(this.spec.spread, Math.pow(u, 1.12))
  }

  private stepCrank(gasTorque: number): void {
    const n = (this.omega * 60) / TWO_PI / this.spec.redline
    const vol = this.spec.litres * 1e-3 * (this.spec.kind === "rotary" ? 2 : 1)
    const fmep = (0.55 + 0.45 * n + 0.75 * n * n) * 1e5 * this.spec.friction
    const strokes = this.spec.kind === "two-stroke" ? TWO_PI : 4 * PI
    let T = gasTorque
    let drag = (fmep * vol) / strokes
    if (this.spec.blown === "roots") {
      drag += ((0.1 * this.boost * vol) / strokes) * 4
    }
    T -= this.omega > 0.5 ? drag : drag * this.omega * 2

    if (this.spec.reductionStart) {
      T += this.kick
        ? this.boot.step(this.omega, this.cold, this.cranking())
        : this.drive.step(this.spec, this.omega, this.cold, this.cranking())
    } else if (this.cranking()) {
      T +=
        Math.max(0, this.starterFree() - this.omega) *
        this.peakTorque *
        (0.09 - 0.022 * this.cold)
    }

    this.torqueLP += (T - this.torqueLP) * DT * 14
    this.showT += (T - this.showT) * DT * 5

    if (!this.holdRpm) {
      let load = 0
      if (this.spec.propeller) {
        const wr = (this.spec.redline * 0.97 * TWO_PI) / 60
        load = this.peakTorque * 0.92 * (this.omega / wr) * (this.omega / wr)
      } else {
        load = this.clutchTorque()
        this.stepCar(load * this.ratio(this.gear) * 0.94)
      }
      this.omega = Math.max(
        0,
        this.omega + ((T - load) / this.spec.inertia) * DT,
      )
    } else if (this.glideT > 0) {
      this.omega += (this.holdOmega - this.omega) * Math.min(1.0, DT / this.glideT)
      this.glideT -= DT
    }
  }

  private clutchTorque(): number {
    if (this.gear === 0) {
      this.twist = this.shaftT = 0
      this.locked = false
      return 0
    }
    const idleW = (this.spec.idle * TWO_PI) / 60
    const redW = (this.spec.redline * TWO_PI) / 60
    const wg = this.wheel * this.ratio(this.gear)
    const d = this.omega - wg
    let engage = this.bite * (1 - smooth01(this.clutchPedal * 1.15))
    if (
      this.locked &&
      !this.shifting &&
      (wg < idleW * 0.9 || (this.pedal < 0.03 && wg < idleW * 1.12))
    ) {
      this.locked = false
    }
    if (!this.locked) {
      if (this.automatic || !this.stallMode || this.launchAssist > 0) {
        const lift = Math.pow(this.pedal, 1.3)
        const bitePoint =
          idleW * 1.42 * (1 - lift) + (idleW + 0.34 * (redW - idleW)) * lift
        engage *= this.launchHold
          ? 0
          : smooth01((this.omega - 0.82 * bitePoint) / (0.55 * bitePoint))
      } else if (this.launchHold) {
        engage = 0
      }
      const spin = this.launchAssist > 0 && this.slip > 0.3
      if (
        !spin &&
        Math.abs(d) < 0.012 * redW &&
        wg > idleW * 1.15 &&
        this.bite > 0.9 &&
        this.clutchPedal < 0.1
      ) {
        this.locked = true
      }
    }
    const cap = this.peakTorque * 2.3 * engage * Math.sqrt(engage)
    if (cap < 1e-6) {
      this.twist = this.shaftT = 0
      return 0
    }
    const wn = TWO_PI * (3.6 + 0.9 * this.gear)
    const K = this.spec.inertia * wn * wn
    const C = 2 * 0.24 * this.spec.inertia * wn
    this.twist += d * DT
    let Ts = K * this.twist + C * d
    if (Math.abs(Ts) > cap) {
      Ts = Ts > 0 ? cap : -cap
      this.twist = (Ts - C * d) / K
    }
    this.shaftT = Ts
    return Ts
  }

  private stepCar(drive: number): void {
    const m = this.spec.mass
    const mw = m * 0.05
    this.slip =
      (this.wheel - this.vel) / Math.max(1.5, Math.max(this.wheel, this.vel))
    this.tyreF =
      m * 9.81 * this.spec.grip * Math.sin(1.5 * Math.atan(8.5 * this.slip))
    const stop = this.brake * Math.min(9.0, this.spec.grip * 10.5) * m
    const before = this.vel
    this.wheel +=
      (DT / mw) *
      (drive - this.tyreF - 0.35 * stop * clampd(this.wheel * 8, 0, 1))
    this.vel +=
      (DT / m) *
      (this.tyreF -
        0.65 * stop * clampd(this.vel * 8, 0, 1) -
        0.12 * m * clampd(this.vel * 4, 0, 1) -
        this.dragK * this.vel * this.vel)
    if (this.wheel < 0) this.wheel = 0
    if (this.vel < 0) this.vel = 0
    this.accel += ((this.vel - before) / DT - this.accel) * DT * 12
  }

  private valveTicks(c: Cylinder, a: number): void {
    const prev = c.lastPh < 0 ? c.lastPh + 720 : c.lastPh
    if (this.spec.kind !== "four-stroke") return
    const n = 0.25 + this.rpm() / this.spec.redline
    const loud =
      this.spec.diesel || this.spec.propeller || this.plain
        ? n * n
        : n * (1 + 0.2 * n)
    if (prev < this.spec.ivc && a >= this.spec.ivc) {
      this.tick += loud * (0.7 + 0.5 * this.rng.uni())
    }
    if (prev < this.spec.evc && a >= this.spec.evc && prev > 90) {
      this.tick += loud * (0.5 + 0.5 * this.rng.uni())
    }
  }

  private stepMechanical(knock: number): number {
    const k = this.knockHp.hp(knock) * 2.2e-4
    this.clunk -= this.clunk * DT * 420
    let low = 1
    let knocks = k
    let ring = 0
    if (this.spec.diesel && !this.plain && !this.spec.pumpInjector) {
      const top = 0.7 * this.spec.redline
      low =
        1 +
        (Math.max(1.0, top / Math.max(this.rpm(), 0.9 * this.spec.idle)) - 1) *
          (1 - this.ease * (0.2 + 0.8 * this.thrLP))
      const f = this.inCabin
        ? 0
        : clampd((low - 1) / (top / this.spec.idle - 1), 0, 1)
      knocks *= 1 + 3 * f
      this.ringing = Math.max(
        this.ringing * (1 - DT / 0.014),
        Math.abs(k),
      )
      ring =
        this.ringLp2.lp(this.ringLp1.lp(this.rng.bi())) *
        this.ringing *
        3 *
        f *
        (1 + 3 * f) *
        low
    }
    const ex =
      (knocks + this.tickLp.lp(this.tick * (0.6 + this.rng.bi())) * 2.0) * low +
      this.clunk * (0.7 + 0.6 * this.rng.bi())
    this.tick -= this.tick * DT * 2600
    const y =
      ring +
      this.res[0].run(ex) * 1.2 +
      this.res[1].run(ex) +
      this.res[2].run(ex) * 0.8
    let mech = this.mechLp.lp(y) * this.gMech * this.spec.mechLevel
    if (this.muteExtras) return mech

    if (this.spec.pumpInjector) {
      const gap = 30 / Math.max(this.rpm(), 300.0)
      const brief = Math.min(1.0, (0.28 * gap) / 0.007)
      this.cam -= (this.cam * DT) / (0.007 * brief)
      this.seat -= (this.seat * DT) / (0.0016 * Math.sqrt(brief))
      const rattle = this.head.run(this.camNoise.bi() * this.cam)
      const tap = this.needle.run(this.camNoise.bi() * this.seat)
      const speed = this.rpm() / this.spec.redline
      mech *= 1 - this.running * (0.48 + 0.33 * this.turbo)
      const fired =
        this.startT >= 0 ? 1 + 7 * Math.exp(-this.startT / 0.35) : 1
      mech +=
        (0.45 + 0.8 * speed + 0.25 * this.turbo) *
        (2.5 * rattle + 1.16 * tap) *
        fired
    }

    if (this.spec.chatter > 0) {
      if (this.chain.uni() < this.rpm() * 0.4 * DT) {
        this.link += 0.3 + this.chain.uni()
      }
      this.link -= this.link * DT * 9000
      const cy =
        3 *
        this.spec.chatter *
        Math.min(1.0, this.spec.idle / Math.max(this.rpm(), 1)) *
        this.link *
        this.chain.bi()
      mech +=
        (this.links[0].run(cy) + 0.8 * this.links[1].run(cy)) *
        (this.kick ? this.puffing : 1)
    }

    mech += this.starterSound()
    if (this.spec.dryClutch > 0) mech += this.clutchRattle()
    if (
      this.spec.gearWhine > 0 &&
      this.gear > 0 &&
      !this.spec.propeller
    ) {
      this.phGear += this.wheel * this.gTop * (1.6 + 0.12 * this.gear) * 7.0 * DT
      if (this.phGear > TWO_PI) {
        this.phGear -= TWO_PI * Math.floor(this.phGear / TWO_PI)
      }
      const l = 0.3 + clampd(Math.abs(this.shaftT) / this.peakTorque, 0, 1)
      mech +=
        (Math.sin(this.phGear) + 0.4 * Math.sin(2 * this.phGear)) *
        this.spec.gearWhine *
        l *
        0.05 *
        clampd(this.vel / 25, 0, 1)
    }
    return mech
  }

  private clutchRattle(): number {
    const idleW = (this.spec.idle * TWO_PI) / 60
    const unloaded =
      1 - clampd((5 * Math.abs(this.shaftT)) / this.peakTorque, 0, 1)
    const slow = 1 - smooth01((this.omega / idleW - 1.3) / 2.7)
    if (
      this.plates.uni() <
      DT *
        this.omega *
        0.9 *
        (1 + 0.8 * Math.cos((this.thetaDeg * PI) / 180))
    ) {
      this.clink += 0.2 + 0.8 * this.plates.uni()
    }
    this.clink -= this.clink * DT * 6000
    const y =
      this.basket[0].run(this.clink) +
      0.7 * this.basket[1].run(this.clink) +
      0.4 * this.basket[2].run(this.clink)
    return (
      y *
      this.spec.dryClutch *
      unloaded *
      slow *
      (0.55 + 0.45 * this.clutchPedal)
    )
  }

  private starterSound(): number {
    if (!this.spec.reductionStart) return 0
    const gain = this.spec.fadeCrank
      ? 1 - smooth01((this.rpm() / this.spec.idle - 0.35) / 0.45)
      : 1
    const y =
      this.spec.startLoud *
      (this.kick
        ? this.boot.sound(this.grit)
        : gain *
          this.drive.coastGain *
          this.drive.sound(this.omega, this.grit, this.spec.starterGear))
    this.cranked = this.spec.starterDull > 0 ? this.dullLp.lp(y) : y
    return this.cranked
  }

  private roadSound(): number {
    if (this.muteExtras || this.spec.propeller) return 0
    const n = this.rng.bi()
    const sp = this.vel / 40
    this.wind =
      this.windHp.hp(this.windLp.lp(n)) *
      (0.2 + 0.75 * this.loose) *
      sp *
      sp
    let y =
      this.roadLp.lp(n) * (0.6 + 2.4 * this.loose) * Math.min(1.5, sp) +
      this.wind

    // Off-road gravel/grass rumble
    if (this.offRoad && this.vel > 0.5) {
      const grv = Math.min(1.4, sp * 1.4)
      const pebble = this.rng.uni() < DT * 75 * grv ? 2.1 : 0.65
      y += this.gravelBp.run(n) * grv * 3.4 * pebble
    }

    // Wet road & puddle spray hiss
    if (this.wetness > 0.05 && this.vel > 1.0) {
      const spray = Math.min(1.5, sp * 1.2) * this.wetness
      y += this.sprayBp.run(n) * spray * 2.8
    }

    const longSlip = clampd((Math.abs(this.slip) - 0.1) * 3.8, 0, 1)
    const latSlip = this.drifting ? 0.75 : 0
    const moveFactor = clampd(
      (this.vel + Math.abs(this.slip) * 10) / 2.5,
      0,
      1,
    )
    const surfaceGrip = (this.offRoad ? 0.2 : 1) * (1 - 0.65 * this.wetness)
    const over = Math.max(longSlip, latSlip) * moveFactor * 0.85 * surfaceGrip
    this.sqEnv += (over - this.sqEnv) * DT * (over > this.sqEnv ? 28 : 10)
    if (this.sqEnv > 0.002) {
      const warble = 0.75 + 0.45 * Math.abs(this.sqWarble.lp(n))
      const squeal =
        (this.sq1.run(n) * 4.8 +
          this.sq2.run(n) * 3.0 +
          this.sq3.run(n) * 1.4) *
        warble *
        this.spec.squeal
      const scrub = this.treadBp.run(n) * 0.8 + this.scrubLp.lp(n) * 0.7
      y += this.sqEnv * (squeal + scrub)
    }
    return y
  }

  private crashSound(): number {
    if (
      this.muteExtras ||
      (this.crashThudEnv < 1e-4 &&
        this.crashCrunchEnv < 1e-4 &&
        this.crashGlassEnv < 1e-4)
    ) {
      return 0
    }
    const n = this.rng.bi()
    let out = 0

    if (this.crashThudEnv > 1e-4) {
      out += this.crashThudBp.run(n) * this.crashThudEnv * 18.0
      this.crashThudEnv -= this.crashThudEnv * DT * 11
    }

    if (this.crashCrunchEnv > 1e-4) {
      // Secondary micro-crunches as panels deform
      const burst = this.rng.uni() < DT * 95 ? 1.6 : 0.7
      const metal =
        this.crashMetal1.run(n) * 7.5 +
        this.crashMetal2.run(n) * 6.5 +
        this.crashMetal3.run(n) * 5.0
      out += metal * this.crashCrunchEnv * burst
      this.crashCrunchEnv -= this.crashCrunchEnv * DT * (7.5 - 2.5 * this.crashIntensity)
    }

    if (this.crashGlassEnv > 1e-4) {
      const sparkle = this.rng.uni() < DT * 140 ? 2.4 : 0.35
      out += this.crashGlassBp.run(n) * this.crashGlassEnv * sparkle * 6.0
      this.crashGlassEnv -= this.crashGlassEnv * DT * 5.5
    }

    return out
  }

  private blowerSound(): number {
    if (this.muteExtras || this.spec.blown === "none") return 0
    this.wob += 0.0006 * (this.rng.bi() - this.wob)
    let y = 0
    if (this.spec.blown === "turbo") {
      const rps = (250 + 2150 * this.turbo) / Math.sqrt(this.spec.spool)
      this.phTurbo += rps * (1 + 0.05 * this.wob) * DT
      this.phTurbo -= Math.floor(this.phTurbo)
      const lvl = Math.pow(this.turbo, 1.6) * (0.35 + 0.65 * this.thr)
      y +=
        (Math.sin(TWO_PI * this.phTurbo) * 0.55 +
          0.3 * Math.sin(4 * PI * this.phTurbo)) *
        lvl *
        0.075 *
        this.spec.whistle
      y +=
        this.whLp.lp(this.rng.bi()) *
        lvl *
        this.turbo *
        0.045 *
        this.spec.whistle *
        this.spec.turboHiss
      if (this.bovT > 0) {
        this.bovT -= DT
        let nz = this.bovLp.lp(this.rng.bi())
        nz = this.bovHp.hp(nz)
        if (this.spec.bov === "blow-off") {
          const t = 0.55 - this.bovT
          y +=
            nz *
            this.bovAmp *
            Math.exp(-t * 8.5) *
            (1 - Math.exp(-t * 220)) *
            0.95
        } else {
          const t = 0.95 - this.bovT
          this.bovPhase += (27 - 15 * t) * DT
          this.bovPhase -= Math.floor(this.bovPhase)
          const chop =
            Math.exp(-this.bovPhase * 5.5) * (1 - Math.exp(-this.bovPhase * 60))
          y += nz * this.bovAmp * chop * Math.exp(-t * 2.6) * 1.5
          y +=
            Math.sin(TWO_PI * this.phTurbo * 0.5) *
            chop *
            this.bovAmp *
            Math.exp(-t * 3) *
            0.1
        }
      }
    } else {
      this.phBlower +=
        (this.omega / TWO_PI) * 2.15 * 6 * (1 + 0.004 * this.wob) * DT
      this.phBlower -= Math.floor(this.phBlower)
      const p = TWO_PI * this.phBlower
      const lvl =
        (0.1 + (0.9 * this.boost) / (this.spec.boostBar * 1e5)) *
        clampd((this.rpm() / this.spec.redline) * 1.5, 0, 1)
      y +=
        (Math.sin(p) +
          0.55 * Math.sin(2 * p + 0.7) +
          0.32 * Math.sin(3 * p + 1.9) +
          0.15 * Math.sin(4 * p)) *
        lvl *
        0.13 *
        this.spec.whistle
    }
    return y
  }

  private propSound(): number {
    if (this.muteExtras) return 0
    const n = this.rpm() / this.spec.redline
    this.phProp +=
      (this.omega / TWO_PI) * this.spec.propGear * this.spec.propBlades * DT
    if (this.phProp >= 1) {
      this.phProp -= Math.floor(this.phProp)
      this.wob = 0.18 * this.rng.bi()
    }
    const w = 0.11 - 0.05 * clampd(n, 0, 1)
    const x = (this.phProp - 0.5) / w
    const bump = -x * Math.exp(-0.5 * x * x)
    const swish =
      this.propHp.hp(this.propLp.lp(this.rng.bi())) *
      (0.35 + 1.4 * Math.exp(-0.5 * x * x))
    return (
      (bump * (1 + this.wob) + swish * 1.6) *
      Math.pow(clampd(n, 0, 1.1), 2.1) *
      this.spec.propLevel *
      1.3
    )
  }
}
