// Unified input: keyboard, gamepad (EvoFox One S / any XInput "standard" pad, remappable)
// and touch (fed in by the UI layer). Produces analog driving inputs + edge-triggered actions.

export type Action =
  | 'upshift' | 'downshift' | 'overtake' | 'aero' | 'limiter' | 'radio' | 'neutral' | 'page'
  | 'selPrev' | 'selNext' | 'inc' | 'dec' | 'pause' | 'reset' | 'bbUp' | 'bbDown'
  | 'diffUp' | 'diffDown' | 'engUp' | 'engDown' | 'rechUp' | 'rechDown' | 'box' | 'drink' | 'mark' | 'mute';

export const ACTION_LABELS: Record<string, string> = {
  steer: 'Steering', throttle: 'Throttle', brake: 'Brake',
  upshift: 'Upshift (+)', downshift: 'Downshift (−)', overtake: 'Overtake (OT)', aero: 'Active Aero (X-mode)',
  limiter: 'Pit Limiter', radio: 'Team Radio', neutral: 'Neutral', page: 'Dash Page',
  selPrev: 'Rotary Select ◀', selNext: 'Rotary Select ▶', inc: 'Rotary +', dec: 'Rotary −',
  pause: 'Pause / Menu', reset: 'Recover Car', box: 'Box Confirm', drink: 'Drink', mark: 'Marker',
  bbUp: 'Brake Bias +', bbDown: 'Brake Bias −', diffUp: 'Diff +', diffDown: 'Diff −',
  engUp: 'Engine Mode +', engDown: 'Engine Mode −', rechUp: 'Recharge +', rechDown: 'Recharge −', mute: 'Mute',
};

export type PadBind =
  | { kind: 'button'; index: number }
  | { kind: 'axis'; index: number; dir: 1 | -1; full: boolean }; // full: axis rests at -1 (trigger as axis)

export interface PadMap {
  steer: { index: number; invert: boolean };
  throttle: PadBind;
  brake: PadBind;
  buttons: Partial<Record<Action, number>>;
}

// Standard mapping (EvoFox One S in XInput/PC mode reports as a standard pad):
// 0 A, 1 B, 2 X, 3 Y, 4 LB, 5 RB, 6 LT, 7 RT, 8 View/Back, 9 Menu/Start, 10 L3, 11 R3,
// 12 D-Up, 13 D-Down, 14 D-Left, 15 D-Right, 16 Home
export const DEFAULT_PAD: PadMap = {
  steer: { index: 0, invert: false },
  throttle: { kind: 'button', index: 7 },
  brake: { kind: 'button', index: 6 },
  buttons: {
    upshift: 5, downshift: 4, overtake: 0, limiter: 1, aero: 2, radio: 3,
    page: 8, pause: 9, neutral: 10, reset: 11,
    inc: 12, dec: 13, selPrev: 14, selNext: 15, box: 16,
  },
};

export const KEYMAP: Record<string, Action> = {
  KeyE: 'upshift', ShiftRight: 'upshift', KeyQ: 'downshift', ControlRight: 'downshift',
  Space: 'overtake', KeyF: 'aero', KeyL: 'limiter', KeyR: 'radio', KeyN: 'neutral', Tab: 'page',
  BracketLeft: 'selPrev', BracketRight: 'selNext', Equal: 'inc', Minus: 'dec', NumpadAdd: 'inc', NumpadSubtract: 'dec',
  Escape: 'pause', KeyP: 'pause', Backspace: 'reset',
  Digit1: 'bbDown', Digit2: 'bbUp', Digit3: 'diffDown', Digit4: 'diffUp', Digit5: 'engDown', Digit6: 'engUp',
  Digit7: 'rechDown', Digit8: 'rechUp', KeyB: 'box', KeyH: 'drink', KeyM: 'mute', KeyK: 'mark',
};
// keys used for driving (not actions)
const DRIVE_KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyZ', 'KeyX', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyC', 'KeyD']);

export interface DriveState { throttle: number; brake: number; steer: number; lookX: number; lookY: number }

export class Input {
  keys = new Set<string>();
  actions: Action[] = [];
  pad: PadMap;
  padIndex = -1;
  padName = '';
  lastSource: 'keyboard' | 'gamepad' | 'touch' = 'keyboard';
  deadzone = 0.06;
  steerGamma = 1.6;
  touch = { steer: 0, throttle: 0, brake: 0, active: false };
  private prevButtons: boolean[] = [];
  private kSteer = 0; private kThr = 0; private kBrk = 0;
  private capturing: ((b: PadBind) => void) | null = null;
  private captureRest: number[] = [];
  private captureBtnRest: number[] = [];
  enabled = true;
  rumbleOn = true;
  onPadChange?: (name: string) => void;

  constructor() {
    const saved = localStorage.getItem('f1c.padmap');
    this.pad = saved ? { ...DEFAULT_PAD, ...JSON.parse(saved) } : structuredClone(DEFAULT_PAD);
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.code === 'Tab' || e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'Backspace') e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      this.lastSource = 'keyboard';
      const a = KEYMAP[e.code];
      if (a && this.enabled) this.actions.push(a);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('gamepadconnected', (e) => {
      this.padIndex = e.gamepad.index; this.padName = e.gamepad.id; this.onPadChange?.(this.padName);
    });
    addEventListener('gamepaddisconnected', (e) => {
      if (e.gamepad.index === this.padIndex) { this.padIndex = -1; this.padName = ''; this.onPadChange?.(''); }
    });
  }

  savePad() { localStorage.setItem('f1c.padmap', JSON.stringify(this.pad)); }
  resetPad() { this.pad = structuredClone(DEFAULT_PAD); this.savePad(); }

  fire(a: Action) { this.actions.push(a); }

  getPad(): Gamepad | null {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    if (this.padIndex >= 0 && pads[this.padIndex]) return pads[this.padIndex];
    for (const p of pads) if (p && p.connected) { this.padIndex = p.index; this.padName = p.id; this.onPadChange?.(p.id); return p; }
    return null;
  }

  captureNext(cb: (b: PadBind) => void) {
    const p = this.getPad();
    this.captureRest = p ? [...p.axes] : [];
    this.captureBtnRest = p ? p.buttons.map((b) => b.value) : [];
    this.capturing = cb;
  }
  cancelCapture() { this.capturing = null; }
  get isCapturing() { return !!this.capturing; }

  readBind(p: Gamepad, b: PadBind): number {
    if (b.kind === 'button') return p.buttons[b.index]?.value ?? 0;
    const v = p.axes[b.index] ?? 0;
    if (b.full) return Math.max(0, Math.min(1, (v * b.dir + 1) / 2));
    return Math.max(0, v * b.dir);
  }

  rumble(strong: number, weak: number, ms: number) {
    if (!this.rumbleOn) return;
    const p = this.getPad();
    const act = (p as unknown as { vibrationActuator?: { playEffect: (t: string, o: object) => Promise<unknown> } })?.vibrationActuator;
    if (act && this.lastSource === 'gamepad') act.playEffect('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) }).catch(() => {});
    if (this.lastSource === 'touch' && navigator.vibrate && ms >= 20) navigator.vibrate(Math.min(ms, 60));
  }

  update(dt: number): DriveState {
    const out: DriveState = { throttle: 0, brake: 0, steer: 0, lookX: 0, lookY: 0 };
    // ---------- keyboard ----------
    const k = this.keys;
    const left = k.has('ArrowLeft') || k.has('KeyA');
    const right = k.has('ArrowRight') || k.has('KeyD');
    const thrK = k.has('ArrowUp') || k.has('KeyW');
    const brkK = k.has('ArrowDown') || k.has('KeyS');
    const sTarget = (right ? 1 : 0) - (left ? 1 : 0);
    // steering returns faster than it builds, like a real driver unwinding
    const sRate = sTarget === 0 || Math.sign(sTarget) !== Math.sign(this.kSteer) ? 5.5 : 2.6;
    this.kSteer += Math.max(-sRate * dt, Math.min(sRate * dt, sTarget - this.kSteer));
    this.kThr += Math.max(-6 * dt, Math.min(3.5 * dt, (thrK ? 1 : 0) - this.kThr));
    this.kBrk += Math.max(-8 * dt, Math.min(7 * dt, (brkK ? 1 : 0) - this.kBrk));
    out.steer = this.kSteer; out.throttle = this.kThr; out.brake = this.kBrk;
    if (k.has('KeyC')) out.lookX = 1; // glance back over shoulder

    // ---------- gamepad ----------
    const p = this.getPad();
    if (p) {
      if (this.capturing) {
        for (let i = 0; i < p.buttons.length; i++) {
          if (p.buttons[i].value > 0.6 && (this.captureBtnRest[i] ?? 0) < 0.3) {
            const cb = this.capturing; this.capturing = null; cb({ kind: 'button', index: i });
            this.prevButtons = p.buttons.map((b) => b.pressed);
            return out;
          }
        }
        for (let i = 0; i < p.axes.length; i++) {
          const rest = this.captureRest[i] ?? 0;
          const dv = p.axes[i] - rest;
          if (Math.abs(dv) > 0.6) {
            const cb = this.capturing; this.capturing = null;
            const full = rest < -0.8 || rest > 0.8;
            cb({ kind: 'axis', index: i, dir: dv > 0 ? 1 : -1, full });
            return out;
          }
        }
        return out;
      }
      const m = this.pad;
      let sx = p.axes[m.steer.index] ?? 0;
      if (m.steer.invert) sx = -sx;
      const dz = this.deadzone;
      sx = Math.abs(sx) < dz ? 0 : Math.sign(sx) * ((Math.abs(sx) - dz) / (1 - dz));
      sx = Math.sign(sx) * Math.pow(Math.abs(sx), this.steerGamma);
      const thr = this.readBind(p, m.throttle);
      const brk = this.readBind(p, m.brake);
      const lx = p.axes[2] ?? 0, ly = p.axes[3] ?? 0;
      const padActive = Math.abs(sx) > 0.02 || thr > 0.02 || brk > 0.02 || p.buttons.some((b) => b.pressed);
      if (padActive) this.lastSource = 'gamepad';
      if (this.lastSource === 'gamepad') {
        out.steer = sx; out.throttle = thr; out.brake = brk;
        out.lookX = Math.abs(lx) > 0.2 ? lx : 0; out.lookY = Math.abs(ly) > 0.2 ? ly : 0;
      }
      // button edges
      for (const [act, idx] of Object.entries(m.buttons) as [Action, number][]) {
        const now = p.buttons[idx]?.pressed ?? false;
        if (now && !this.prevButtons[idx] && this.enabled) this.actions.push(act);
      }
      this.prevButtons = p.buttons.map((b) => b.pressed);
    }

    // ---------- touch ----------
    if (this.touch.active) {
      this.lastSource = 'touch';
      out.steer = this.touch.steer; out.throttle = this.touch.throttle; out.brake = this.touch.brake;
    }
    return out;
  }

  consume(): Action[] {
    const a = this.actions;
    this.actions = [];
    return a;
  }

  isDriveKey(code: string) { return DRIVE_KEYS.has(code); }
}
