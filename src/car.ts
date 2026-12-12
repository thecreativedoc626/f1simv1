// 2026-spec F1 car model: dynamic bicycle model with Pacejka-lite tyres, downforce,
// 8-speed seamless gearbox, ~400 kW ICE + 350 kW MGU-K, active aero (X/Z mode),
// Overtake mode, brake bias, differential, tyre temperatures and wear.
import { TrackData, queryTrack, HALF_WIDTH, KERB_WIDTH, WALL_DIST, STEP } from './track';

export interface DriverInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1..1 (+ = right)
}

export interface Assists {
  steering: number; // 0..1 speed-sensitive steering reduction
  abs: boolean;
  tc: boolean;
  stability: boolean;
  autoShift: boolean;
}

export type Compound = 'S' | 'M' | 'H';
const COMPOUND = { S: { mu: 1.0, wear: 1.6, warm: 1.3 }, M: { mu: 0.975, wear: 1.0, warm: 1.0 }, H: { mu: 0.95, wear: 0.6, warm: 0.8 } };

const G = 9.81;
const RHO = 1.2;
const MASS = 768 + 70; // car + driver + fuel at start
const WB = 3.4, A = 1.85, B = WB - 1.85, CGH = 0.28;
const IZ = 1250;
const RW = 0.36; // wheel radius
const IDLE = 4000, LIMIT = 12800, MAXSHIFT = 12500;
// top speeds per gear at LIMIT rpm (km/h) -> ratios
const GEAR_TOP = [0, 96, 134, 170, 205, 240, 274, 309, 352];
export const RATIOS = GEAR_TOP.map((v, g) => (g === 0 ? 0 : (LIMIT * 2 * Math.PI / 60) * RW / (v / 3.6)));
export const GEARS = 8;

export const ENG_MODES = [
  { name: 'QUALI', torque: 1.04, fuel: 1.25, deploy: 1.0 },
  { name: 'PUSH', torque: 1.0, fuel: 1.1, deploy: 0.8 },
  { name: 'RACE', torque: 0.97, fuel: 1.0, deploy: 0.6 },
  { name: 'SAVE', torque: 0.92, fuel: 0.85, deploy: 0.4 },
];
export const RECH_MODES = [
  { name: 'LOW', regen: 250e3, clip: 0 },
  { name: 'MED', regen: 350e3, clip: 80e3 },
  { name: 'HIGH', regen: 350e3, clip: 150e3 },
];

export type Surface = 'asphalt' | 'kerb' | 'grass' | 'gravel';

function torqueCurve(rpm: number): number {
  // normalised ICE torque, peak 10–11k
  if (rpm < 4000) return 0.45;
  if (rpm < 10000) return 0.55 + 0.45 * ((rpm - 4000) / 6000) ** 0.8;
  if (rpm < 11200) return 1.0;
  return 1.0 - 0.12 * ((rpm - 11200) / 1600);
}

function pacejka(alpha: number, fzmu: number, Bc: number): number {
  // lateral force (positive for positive slip)
  const Cc = 1.35;
  return fzmu * Math.sin(Cc * Math.atan(Bc * alpha));
}

export class Car {
  // state
  x = 0; z = 0; psi = 0; vx = 0; vy = 0; r = 0;
  gear = 0; // 0 = neutral
  rpm = IDLE;
  clutchHeld = true; // held at start until lights out
  launched = false;
  shiftTimer = 0; // seamless shift torque blip
  lastShiftDir = 0;
  steerAngle = 0; // road wheel angle (rad)
  steerInput = 0;
  throttle = 0; brake = 0;
  // systems
  engMode = 2;
  rechMode = 1;
  brakeBias = 57.5;
  diff = 6; // 1..11
  aeroX = false; // straight-line mode open
  overtake = false;
  otAvailable = true;
  otEnergy = 0; // extra J granted for the lap
  battery = 4e6; // J
  readonly batteryMax = 4e6;
  fuel = 70; // kg
  pitLimiter = false;
  compound: Compound = 'S';
  tyreTemp = [75, 75, 75, 75]; // FL FR RL RR surface temps
  tyreWear = [0, 0, 0, 0]; // 0..1
  // telemetry / FX
  ax = 0; ay = 0; // body accelerations (m/s^2)
  surface: Surface = 'asphalt';
  wheelspin = 0; lockFront = 0; lockRear = 0; slide = 0;
  kerbHit = 0; impact = 0; limiterCut = false; revCut = false;
  ersPower = 0; // + deploy, - harvest (W)
  icePower = 0;
  downshiftDenied = 0;
  // track
  ti = 0; td = 0; ts = 0;
  wheelRot = 0;
  speedKmh = 0;

  constructor(public track: TrackData, public assists: Assists) {}

  placeOnGrid(slot = 0) {
    const t = this.track;
    const back = 12 + slot * 8;
    const i = (t.startIndex - Math.round(back / STEP) + t.n) % t.n;
    const side = slot % 2 === 0 ? -2.5 : 2.5;
    this.x = t.px[i] + -t.tz[i] * side;
    this.z = t.pz[i] + t.tx[i] * side;
    this.psi = Math.atan2(t.tz[i], t.tx[i]);
    this.vx = this.vy = this.r = 0;
    this.gear = 0;
    this.rpm = IDLE;
    this.clutchHeld = true;
    this.launched = false;
    this.ti = i;
  }

  resetToTrack() {
    const t = this.track;
    const q = queryTrack(t, this.x, this.z, this.ti);
    const i = q.i;
    this.x = t.px[i]; this.z = t.pz[i];
    this.psi = Math.atan2(t.tz[i], t.tx[i]);
    this.vx = 0; this.vy = 0; this.r = 0;
    this.gear = 1;
    this.aeroX = false;
  }

  get speed() { return Math.hypot(this.vx, this.vy); }

  shiftUp(): boolean {
    if (this.gear >= GEARS) return false;
    this.gear++;
    this.shiftTimer = 0.04;
    this.lastShiftDir = 1;
    return true;
  }

  shiftDown(): boolean {
    if (this.gear <= 0) return false;
    if (this.gear === 1) { this.gear = 0; this.lastShiftDir = -1; return true; }
    const g = this.gear - 1;
    const rpmAfter = (this.vx / RW) * RATIOS[g] * 60 / (2 * Math.PI);
    if (rpmAfter > LIMIT + 300) { this.downshiftDenied = 0.8; return false; }
    this.gear = g;
    this.shiftTimer = 0.06;
    this.lastShiftDir = -1;
    return true;
  }

  neutral() { this.gear = 0; }

  toggleAero() {
    if (this.aeroX) { this.aeroX = false; return; }
    if (this.speedKmh > 120) this.aeroX = true;
  }

  activateOvertake() {
    if (this.overtake) { this.overtake = false; return; }
    if (this.otAvailable && this.speedKmh > 60) {
      this.overtake = true;
      this.otAvailable = false;
      this.otEnergy = 0.5e6;
    }
  }

  newLap() {
    this.otAvailable = true;
  }

  step(dt: number, inp: DriverInput, events: { shifted?: (dir: number) => void } = {}) {
    const sub = 4;
    const h = dt / sub;
    for (let k = 0; k < sub; k++) this.substep(h, inp, events);
    this.speedKmh = this.vx * 3.6;
  }

  private substep(h: number, inp: DriverInput, events: { shifted?: (dir: number) => void }) {
    const t = this.track;
    const as = this.assists;
    const v = Math.max(0, this.vx);
    const comp = COMPOUND[this.compound];

    // ---------- inputs ----------
    this.throttle = inp.throttle;
    this.brake = inp.brake;
    {
      // steering: rate-limited, speed sensitive
      const maxLock = 0.34;
      const reduce = 1 + as.steering * (v / 26) ** 2;
      const target = inp.steer * maxLock / reduce;
      const rate = 3.2 * h * maxLock;
      this.steerAngle += Math.max(-rate, Math.min(rate, target - this.steerAngle));
      this.steerInput = inp.steer;
    }

    // ---------- aero ----------
    if (this.aeroX && (inp.brake > 0.15 || Math.abs(inp.steer) > 0.55)) this.aeroX = false;
    const cda = this.aeroX ? 0.82 : 1.18;
    const cla = this.aeroX ? 2.05 : 3.7;
    const q = 0.5 * RHO * v * v;
    const drag = q * cda;
    const down = q * cla;
    const aeroBal = this.aeroX ? 0.47 : 0.43;

    // ---------- surface ----------
    const tq = queryTrack(t, this.x, this.z, this.ti);
    this.ti = tq.i; this.td = tq.d; this.ts = tq.s;
    const ad = Math.abs(tq.d);
    let surfMu = 1, surfDrag = 0;
    const kerbHere = tq.d > 0 ? t.kerbR[tq.i] : t.kerbL[tq.i];
    if (ad < HALF_WIDTH) this.surface = 'asphalt';
    else if (ad < HALF_WIDTH + KERB_WIDTH && kerbHere) { this.surface = 'kerb'; surfMu = 0.93; }
    else if (t.runoff[tq.i]) { this.surface = 'gravel'; surfMu = 0.45; surfDrag = 0.3 * MASS * G; }
    else { this.surface = 'grass'; surfMu = 0.55; surfDrag = 0.18 * MASS * G; }
    this.kerbHit = this.surface === 'kerb' ? 1 : this.kerbHit * 0.9;

    // ---------- loads ----------
    const mass = MASS - 70 + this.fuel;
    const wf = mass * G * 0.455 + down * aeroBal - (mass * this.ax * CGH) / WB;
    const wr = mass * G * 0.545 + down * (1 - aeroBal) + (mass * this.ax * CGH) / WB;
    const fzf = Math.max(200, wf), fzr = Math.max(200, wr);
    const tyreGrip = (i: number) => {
      const T = this.tyreTemp[i];
      const win = 1 - Math.min(0.3, ((T - 100) / 55) ** 2 * 0.3);
      return win * (1 - this.tyreWear[i] * 0.25);
    };
    const gripF = (tyreGrip(0) + tyreGrip(1)) / 2, gripR = (tyreGrip(2) + tyreGrip(3)) / 2;
    const MU = 1.72 * comp.mu * surfMu;
    // load sensitivity: grip coefficient drops slightly with very high load
    const muF = MU * 0.95 * gripF * (1 - Math.min(0.22, fzf / 90000));
    const muR = MU * 1.1 * gripR * (1 - Math.min(0.22, fzr / 110000));
    let capF = muF * fzf, capR = muR * fzr;

    // ---------- powertrain ----------
    const em = ENG_MODES[this.engMode];
    const wheelRpm = (v / RW) * 60 / (2 * Math.PI);
    this.shiftTimer = Math.max(0, this.shiftTimer - h);
    this.downshiftDenied = Math.max(0, this.downshiftDenied - h);
    let thr = inp.throttle;
    // pit limiter
    this.limiterCut = false;
    if (this.pitLimiter) {
      const lim = 80 / 3.6;
      if (v > lim) { thr = 0; this.limiterCut = true; } else if (v > lim - 1.5) thr = Math.min(thr, 0.25);
    }
    let driveForce = 0;
    const ratio = RATIOS[this.gear];
    if (this.gear === 0 || this.clutchHeld) {
      // free revving
      const target = IDLE + thr * (LIMIT - IDLE);
      this.rpm += (target - this.rpm) * Math.min(1, h * (thr > this.rpm / LIMIT ? 9 : 4));
      this.revCut = this.rpm > LIMIT - 100 && thr > 0.95;
      if (this.revCut) this.rpm = LIMIT - 250 * Math.random();
      this.icePower = 0;
    } else {
      const coupled = wheelRpm * ratio;
      const launchRpm = 5500 + thr * 4500;
      let rpm: number;
      let slip = false;
      if (coupled < launchRpm && thr > 0.05) {
        // clutch slipping (launch / low speed)
        rpm = this.rpm + (launchRpm - this.rpm) * Math.min(1, h * 8);
        slip = true;
      } else if (coupled < IDLE) {
        rpm = IDLE; slip = true; // anti-stall
      } else rpm = coupled;
      this.revCut = false;
      if (rpm >= LIMIT) { rpm = LIMIT; this.revCut = true; }
      this.rpm = rpm;
      let tq = torqueCurve(rpm) * 395 * em.torque * thr;
      if (this.revCut) tq *= Math.random() < 0.5 ? 0 : 0.4;
      if (this.shiftTimer > 0) tq *= 0.65;
      // engine braking on overrun
      if (thr < 0.05 && !slip) tq = -45 * (rpm / LIMIT);
      driveForce = (tq * ratio * 0.93) / RW;
      if (slip && thr > 0.05) driveForce *= 0.9;
      this.icePower = Math.max(0, tq) * rpm * 2 * Math.PI / 60;
      // fuel
      this.fuel = Math.max(0, this.fuel - (this.icePower / 4.2e7 / 0.5) * h * em.fuel * 0.35);
    }
    // ---------- ERS ----------
    this.ersPower = 0;
    const kph = v * 3.6;
    if (this.gear > 0 && !this.clutchHeld && thr > 0.2 && this.launched) {
      let taper = Math.max(0, Math.min(1, (335 - kph) / 75));
      if (this.overtake) taper = Math.max(0, Math.min(1, (372 - kph) / 35));
      let p = 350e3 * taper * em.deploy * Math.min(1, (thr - 0.2) / 0.6);
      if (kph < 40) p *= kph / 40;
      // ECU deploy map: back off as the battery empties (not in Overtake)
      if (!this.overtake) p *= Math.min(1, 0.3 + (this.battery / this.batteryMax) * 1.6);
      const avail = this.battery + (this.overtake ? this.otEnergy : 0);
      if (avail <= 0) p = 0;
      // superclip: harvest at full throttle at the end of straights
      const rm = RECH_MODES[this.rechMode];
      if (rm.clip > 0 && kph > (rm.clip > 100e3 ? 285 : 305) && !this.overtake) p = -rm.clip;
      this.ersPower = p;
      if (p > 0 && v > 1) driveForce += p / Math.max(v, 8);
      else if (p < 0 && v > 1) driveForce += p / v;
      const e = p * h;
      if (this.overtake && e > 0 && this.otEnergy > 0) {
        this.otEnergy = Math.max(0, this.otEnergy - e);
        if (this.otEnergy <= 0 && this.battery <= 0) this.overtake = false;
      } else this.battery = Math.min(this.batteryMax, Math.max(0, this.battery - e));
      if (this.overtake && this.otEnergy <= 0 && kph > 340) this.overtake = false;
    }
    if (this.gear > 0 && this.launched && thr <= 0.2 && v > 12 && inp.brake <= 0.01) {
      const p = 250e3 * (1 - thr / 0.2);
      this.ersPower = -p;
      driveForce -= (p * 0.5) / v;
      this.battery = Math.min(this.batteryMax, this.battery + p * h);
    }
    // ---------- brakes ----------
    let brakeF = 0, brakeR = 0;
    this.lockFront = 0; this.lockRear = 0;
    if (inp.brake > 0.01 && v > 0.5) {
      const sys = (muF * fzf + muR * fzr) * 0.9 * inp.brake;
      const bias = this.brakeBias / 100;
      brakeF = sys * bias; brakeR = sys * (1 - bias);
      if (as.abs) { brakeF = Math.min(brakeF, capF * 0.9); brakeR = Math.min(brakeR, capR * 0.88); }
      if (brakeF > capF) { this.lockFront = Math.min(1, brakeF / capF - 1.0); brakeF = capF * 0.82; capF *= 0.35; }
      if (brakeR > capR) { this.lockRear = Math.min(1, brakeR / capR - 1.0); brakeR = capR * 0.82; capR *= 0.4; }
      // harvest under braking
      const rm = RECH_MODES[this.rechMode];
      const harvest = Math.min(rm.regen, (brakeF + brakeR) * v);
      this.battery = Math.min(this.batteryMax, this.battery + harvest * h);
      this.ersPower = -harvest;
    }
    // ---------- traction (rear) ----------
    const diffLock = 0.9 + (this.diff - 1) * 0.02; // 0.9..1.1
    let fxr = driveForce;
    this.wheelspin = 0;
    const tracCap = capR * diffLock;
    if (fxr > tracCap) {
      if (as.tc) fxr = tracCap * 0.8;
      else { this.wheelspin = Math.min(1, (fxr / tracCap - 1) * 2 + 0.1); fxr = tracCap * 0.88; }
    }
    // combined slip: remaining lateral capacity of rear
    const usedR = Math.min(0.995, Math.abs(fxr - brakeR) / Math.max(1, capR));
    const latCapR = capR * Math.sqrt(1 - usedR * usedR);
    const usedF = Math.min(0.995, brakeF / Math.max(1, capF));
    const latCapF = capF * Math.sqrt(1 - usedF * usedF);

    // ---------- lateral dynamics ----------
    const d = this.steerAngle;
    let fyf = 0, fyr = 0;
    if (v > 3) {
      const af = Math.atan2(this.vy + A * this.r, v) - d;
      const ar = Math.atan2(this.vy - B * this.r, v);
      fyf = -pacejka(af, latCapF, 24);
      fyr = -pacejka(ar, latCapR, 24 + (this.diff - 6) * 0.5);
      this.slide = Math.max(0, Math.abs(ar) - 0.07) * 6 + Math.max(0, Math.abs(af) - 0.09) * 4;
    } else this.slide = 0;
    // rotation balance from diff (open diff = more rotation)
    const diffYaw = 1.0;

    const rolling = 0.015 * mass * G * Math.sign(v) + surfDrag * Math.sign(v) * Math.min(1, v / 5);
    const fxTotal = fxr - brakeF - brakeR - drag - rolling - fyf * Math.sin(d);
    let dvx = fxTotal / mass + this.vy * this.r;
    let dvy = (fyf * Math.cos(d) + fyr) / mass - v * this.r;
    let dr = (A * fyf * Math.cos(d) * diffYaw - B * fyr) / IZ;

    if (v <= 3) {
      // kinematic at low speed
      this.vy *= 0.8;
      dvy = 0;
      const rTarget = (v * Math.tan(d)) / WB;
      dr = (rTarget - this.r) / Math.max(h, 0.02);
    }
    if (as.stability && v > 3) {
      // yaw damping toward kinematic yaw-rate
      const rk = (v * Math.tan(d)) / WB;
      const ex = this.r - rk;
      if (Math.abs(this.vy) > 0.6 || Math.abs(ex) > 0.25) dr -= ex * 6;
      dvy -= this.vy * 1.5;
    }
    this.vx += dvx * h;
    if (this.vx < 0 && inp.brake > 0) this.vx = Math.max(this.vx, 0);
    if (this.vx < 0.05 && thr < 0.05 && driveForce <= 0) { this.vx = Math.max(0, this.vx); }
    this.vy += dvy * h;
    this.r += dr * h;
    this.ax = this.ax + (dvx - this.vy * this.r - this.ax) * Math.min(1, h * 20);
    this.ay = this.ay + ((fyf * Math.cos(d) + fyr) / mass - this.ay) * Math.min(1, h * 20);
    if (this.vx < 0.3 && Math.abs(this.vy) < 0.3) { this.r *= 0.9; }

    // integrate
    const c = Math.cos(this.psi), s = Math.sin(this.psi);
    this.x += (this.vx * c - this.vy * s) * h;
    this.z += (this.vx * s + this.vy * c) * h;
    this.psi += this.r * h;
    this.wheelRot += (this.vx / RW) * h;

    // ---------- walls ----------
    this.impact *= 0.9;
    const q2 = queryTrack(t, this.x, this.z, this.ti);
    if (Math.abs(q2.d) > WALL_DIST - 1.2) {
      const nx = -t.tz[q2.i] * Math.sign(q2.d), nz = t.tx[q2.i] * Math.sign(q2.d);
      const pen = Math.abs(q2.d) - (WALL_DIST - 1.2);
      this.x -= nx * pen; this.z -= nz * pen;
      // world velocity
      let wx = this.vx * c - this.vy * s, wz = this.vx * s + this.vy * c;
      const vn = wx * nx + wz * nz;
      if (vn > 0) {
        this.impact = Math.min(1, vn / 25 + 0.2);
        wx -= 1.5 * vn * nx; wz -= 1.5 * vn * nz;
        wx *= 0.82; wz *= 0.82;
        this.vx = wx * c + wz * s;
        this.vy = -wx * s + wz * c;
        this.r *= 0.4;
        this.tyreWear = this.tyreWear.map((w) => Math.min(1, w + vn * 0.002));
      }
    }

    // ---------- tyres: temperature & wear ----------
    // heat from sliding power (|F|*slip*v), rolling work, lockups and wheelspin
    let pf = 0, pr = 0;
    if (v > 3) {
      const af = Math.atan2(this.vy + A * this.r, v) - d;
      const ar = Math.atan2(this.vy - B * this.r, v);
      pf = Math.abs(fyf * af) * v + brakeF * v * 0.04 + this.lockFront * 25000;
      pr = Math.abs(fyr * ar) * v + Math.abs(fxr) * v * 0.03 + brakeR * v * 0.04 + this.wheelspin * 12000 + this.lockRear * 25000;
    }
    const corner = Math.max(-1, Math.min(1, this.ay / 40)); // + = right turn loads left tyres
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      const left = i % 2 === 0;
      const side = 1 + (left ? corner : -corner) * 0.6;
      const pw = (front ? pf : pr) * 0.5 * side;
      const heat = (pw / 4200 + v * 0.05) * comp.warm;
      const cool = (this.tyreTemp[i] - 28) * (0.035 + v * 0.0012);
      this.tyreTemp[i] = Math.max(20, this.tyreTemp[i] + (heat - cool) * h);
      const over = Math.max(0, this.tyreTemp[i] - 115) * 0.02;
      this.tyreWear[i] = Math.min(1, this.tyreWear[i] + (pw * 1.6e-10 * (1 + over) + (front ? this.lockFront : this.lockRear) * 4e-5) * comp.wear * h * 60);
    }

    // auto shift
    if (as.autoShift && !this.clutchHeld && this.launched) {
      if (this.gear === 0 && thr > 0.1) this.gear = 1;
      if (this.gear > 0 && this.gear < GEARS && this.rpm > MAXSHIFT - 200 && thr > 0.5) { if (this.shiftUp()) events.shifted?.(1); }
      else if (this.gear > 1) {
        const lower = wheelRpm * RATIOS[this.gear - 1];
        if (lower < 10600 && wheelRpm * RATIOS[this.gear] < 8800) { if (this.shiftDown()) events.shifted?.(-1); }
      }
    }
  }
}

export const ENGINE = { IDLE, LIMIT, MAXSHIFT };
