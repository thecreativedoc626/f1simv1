// Menus, controller-mapping screen (EvoFox One S layout), settings and touch overlay.
import { Input, ACTION_LABELS, PadBind, KEYMAP, Action } from './input';
import { TEAMS, Team } from './teams';
import type { Compound } from './car';

export interface Settings {
  team: string; compound: Compound;
  steeringAssist: number; stability: boolean; tc: boolean; abs: boolean; autoShift: boolean;
  fov: number; head: number; shake: number; quality: 'low' | 'medium' | 'high';
  miniHud: boolean; map: boolean; volume: number; voice: boolean; rumble: boolean;
  touch: boolean; tilt: boolean; touchSens: number;
  deadzone: number; gamma: number;
}

const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window || navigator.maxTouchPoints > 1;
const isIPad = /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

export const DEFAULTS: Settings = {
  team: 'mclaren', compound: 'S',
  steeringAssist: 0.6, stability: true, tc: true, abs: true, autoShift: false,
  fov: isTouch ? 72 : 62, head: 1, shake: 1, quality: isIPad ? 'medium' : isTouch ? 'low' : 'high',
  miniHud: true, map: true, volume: 0.8, voice: true, rumble: true,
  touch: isTouch, tilt: false, touchSens: 1,
  deadzone: 0.06, gamma: 1.6,
};

export function loadSettings(): Settings {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('f1c.settings') || '{}') }; } catch { return { ...DEFAULTS }; }
}
export function saveSettings(s: Settings) { localStorage.setItem('f1c.settings', JSON.stringify(s)); }

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ----------------------------------------------------------------------------
// Controller diagram (Xbox-style layout used by the EvoFox One S)
// ----------------------------------------------------------------------------
interface CtlDef { idx: number; x: number; y: number; shape: 'circle' | 'trig' | 'bump' | 'dpad' | 'pill' | 'stick'; glyph?: string; name: string; dir?: string }
const OX = 150, OY = 18;
const CTLS: CtlDef[] = [
  { idx: 6, x: 150, y: 32, shape: 'trig', name: 'LT', glyph: 'LT' },
  { idx: 7, x: 450, y: 32, shape: 'trig', name: 'RT', glyph: 'RT' },
  { idx: 4, x: 158, y: 74, shape: 'bump', name: 'LB', glyph: 'LB' },
  { idx: 5, x: 442, y: 74, shape: 'bump', name: 'RB', glyph: 'RB' },
  { idx: 10, x: 180, y: 160, shape: 'stick', name: 'L3 (press)', glyph: 'L' },
  { idx: 11, x: 372, y: 238, shape: 'stick', name: 'R3 (press)', glyph: 'R' },
  { idx: 12, x: 232, y: 214, shape: 'dpad', name: 'D-pad ▲', dir: 'u' },
  { idx: 13, x: 232, y: 262, shape: 'dpad', name: 'D-pad ▼', dir: 'd' },
  { idx: 14, x: 208, y: 238, shape: 'dpad', name: 'D-pad ◀', dir: 'l' },
  { idx: 15, x: 256, y: 238, shape: 'dpad', name: 'D-pad ▶', dir: 'r' },
  { idx: 3, x: 420, y: 130, shape: 'circle', name: 'Y', glyph: 'Y' },
  { idx: 0, x: 420, y: 190, shape: 'circle', name: 'A', glyph: 'A' },
  { idx: 2, x: 390, y: 160, shape: 'circle', name: 'X', glyph: 'X' },
  { idx: 1, x: 450, y: 160, shape: 'circle', name: 'B', glyph: 'B' },
  { idx: 8, x: 268, y: 160, shape: 'pill', name: 'View / Back', glyph: '⧉' },
  { idx: 9, x: 332, y: 160, shape: 'pill', name: 'Menu / Start', glyph: '≡' },
  { idx: 16, x: 300, y: 112, shape: 'circle', name: 'Home', glyph: '⌂' },
];
const BUTTON_NAMES: Record<number, string> = Object.fromEntries(CTLS.map((c) => [c.idx, c.name]));

export function bindName(b: PadBind): string {
  if (b.kind === 'button') return BUTTON_NAMES[b.index] ?? `Button ${b.index}`;
  return `Axis ${b.index}${b.dir > 0 ? '+' : '−'}${b.full ? ' (trigger)' : ''}`;
}

function svgEl(tag: string, attrs: Record<string, string | number>, parent?: Element) {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}

export class UI {
  settings: Settings;
  onStart?: () => void;
  onTeam?: (t: Team) => void;
  onCompound?: (c: Compound) => void;
  onSettings?: (s: Settings) => void;
  onResume?: () => void; onRestart?: () => void; onRecover?: () => void; onQuit?: () => void;
  private returnTo: string | null = null;
  private ctlEls = new Map<number, SVGElement>();
  private stickDots: SVGElement[] = [];
  touchState = { steer: 0, thr: 0, brk: 0, steerTarget: 0, thrT: 0, brkT: 0, active: false };
  private tilt = 0;

  constructor(private input: Input) {
    this.settings = loadSettings();
    this.buildMenu();
    this.buildPause();
    this.buildControls();
    this.buildSettings();
    this.buildTouch();
    input.onPadChange = () => this.updatePadStatus();
  }

  show(id: string) { $(id).classList.remove('hidden'); }
  hide(id: string) { $(id).classList.add('hidden'); }
  isOpen(id: string) { return !$(id).classList.contains('hidden'); }

  // ---------------- main menu ----------------
  private buildMenu() {
    const box = $('teams');
    for (const t of TEAMS) {
      const b = document.createElement('button');
      b.className = 'team';
      b.style.setProperty('--c', t.ui);
      b.dataset.id = t.id;
      b.innerHTML = `<div class="n">${t.name}</div><div class="e">${t.engine.supplier} power unit</div><div class="sw"><i style="background:${t.primary}"></i><i style="background:${t.secondary}"></i><i style="background:${t.accent}"></i></div>`;
      b.onclick = () => { this.settings.team = t.id; this.save(); this.refreshMenu(); this.onTeam?.(t); };
      box.appendChild(b);
    }
    document.querySelectorAll<HTMLButtonElement>('#compounds .chip').forEach((b) => {
      b.onclick = () => { this.settings.compound = b.dataset.c as Compound; this.save(); this.refreshMenu(); this.onCompound?.(this.settings.compound); };
    });
    $('btn-start').onclick = () => this.onStart?.();
    $('btn-controls').onclick = () => { this.returnTo = 'menu'; this.show('controls'); };
    $('btn-settings').onclick = () => { this.returnTo = 'menu'; this.loadSettingsForm(); this.show('settings'); };
    $('btn-fs').onclick = () => this.fullscreen();
    this.refreshMenu();
  }

  fullscreen() {
    const el = document.documentElement;
    if (!document.fullscreenElement) {
      const req = el.requestFullscreen?.bind(el) ?? (el as unknown as { webkitRequestFullscreen?: () => Promise<void> }).webkitRequestFullscreen?.bind(el);
      if (!req) { alert('On iPad: tap Share → "Add to Home Screen" and launch F1 Cockpit from the Home Screen for full-screen play.'); return; }
      Promise.resolve(req()).then(() => (screen.orientation as unknown as { lock?: (o: string) => Promise<void> })?.lock?.('landscape').catch(() => {})).catch(() => {});
    } else document.exitFullscreen?.();
  }

  refreshMenu() {
    const s = this.settings;
    document.querySelectorAll<HTMLButtonElement>('.team').forEach((b) => b.classList.toggle('sel', b.dataset.id === s.team));
    document.querySelectorAll<HTMLButtonElement>('#compounds .chip').forEach((b) => b.classList.toggle('sel', b.dataset.c === s.compound));
    const t = TEAMS.find((x) => x.id === s.team)!;
    const best = localStorage.getItem(`f1c.best.${t.id}`);
    const bt = best ? JSON.parse(best).time as number : null;
    $('teaminfo').innerHTML = `<b>${t.name}</b><br>${t.engine.supplier} V6 turbo-hybrid · ${t.wheelShape === 'closed' ? 'closed-top' : t.wheelShape === 'butterfly' ? 'butterfly' : 'open-top'} wheel<br>Personal best: <b>${bt ? fmt(bt) : '—'}</b>`;
    document.documentElement.style.setProperty('--accent', accentFor(t));
    $('menu-foot').innerHTML = `Keyboard: <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> drive · <kbd>E</kbd>/<kbd>Q</kbd> shift · <kbd>Space</kbd> Overtake · <kbd>F</kbd> Aero · <kbd>L</kbd> Pit limiter · <kbd>R</kbd> Radio · <kbd>Esc</kbd> pause<br>Controller: RT/LT pedals · RB/LB shift · A Overtake · X Aero · B Limiter · Y Radio · D-pad rotaries<br>Fan-made, personal use only. Not affiliated with Formula 1 or any team.`;
  }

  save() { saveSettings(this.settings); }

  // ---------------- pause ----------------
  private buildPause() {
    $('p-resume').onclick = () => this.onResume?.();
    $('p-restart').onclick = () => this.onRestart?.();
    $('p-recover').onclick = () => this.onRecover?.();
    $('p-quit').onclick = () => this.onQuit?.();
    $('p-controls').onclick = () => { this.returnTo = 'pause'; this.show('controls'); };
    $('p-settings').onclick = () => { this.returnTo = 'pause'; this.loadSettingsForm(); this.show('settings'); };
    document.querySelectorAll<HTMLButtonElement>('[data-close]').forEach((b) => {
      b.onclick = () => { this.closeSub(); };
    });
  }

  closeSub() {
    this.input.cancelCapture();
    this.hide('capture');
    this.hide('controls'); this.hide('settings');
  }

  // ---------------- controls ----------------
  private buildControls() {
    document.querySelectorAll<HTMLButtonElement>('.tabs button').forEach((b) => {
      b.onclick = () => {
        document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
        ['pad', 'kb', 'touch'].forEach((t) => $(`tab-${t}`).classList.toggle('hidden', t !== b.dataset.tab));
      };
    });
    this.drawPadSvg();
    this.buildMapTable();
    this.buildKeyboard();
    const dz = $<HTMLInputElement>('o-dz'), gm = $<HTMLInputElement>('o-gamma'), inv = $<HTMLInputElement>('o-invert');
    dz.value = String(this.settings.deadzone); gm.value = String(this.settings.gamma); inv.checked = this.input.pad.steer.invert;
    dz.oninput = () => { this.settings.deadzone = +dz.value; this.input.deadzone = +dz.value; this.save(); };
    gm.oninput = () => { this.settings.gamma = +gm.value; this.input.steerGamma = +gm.value; this.save(); };
    inv.onchange = () => { this.input.pad.steer.invert = inv.checked; this.input.savePad(); };
    $('pad-reset').onclick = () => { this.input.resetPad(); inv.checked = false; this.buildMapTable(); this.drawPadSvg(); };
    $('cap-cancel').onclick = () => { this.input.cancelCapture(); this.hide('capture'); };
    this.updatePadStatus();
  }

  updatePadStatus() {
    const el = $('padstatus');
    if (this.input.padName) {
      const std = this.input.getPad()?.mapping === 'standard';
      el.className = 'padstatus ok';
      el.textContent = `Connected: ${this.input.padName}${std ? ' — standard (Xbox) layout detected ✓' : ' — non-standard layout: use Rebind if buttons don’t match'}`;
    } else {
      el.className = 'padstatus';
      el.textContent = 'No controller detected — connect your EvoFox One S (PC / X-input mode) and press any button.';
    }
  }

  drawPadSvg() {
    const svg = $('padsvg') as unknown as SVGSVGElement;
    svg.innerHTML = '';
    this.ctlEls.clear();
    const g = svgEl('g', { transform: `translate(${OX},${OY})` }, svg);
    svgEl('path', { class: 'body', d: 'M128 92 C88 98 58 160 48 250 C40 322 70 362 112 352 C150 342 174 292 210 282 L390 282 C426 292 450 342 488 352 C530 362 560 322 552 250 C542 160 512 98 472 92 C424 86 384 100 300 100 C216 100 176 86 128 92 Z' }, g);
    // sticks wells
    for (const [x, y] of [[180, 160], [372, 238]]) svgEl('circle', { cx: x, cy: y, r: 34, fill: '#191b20', stroke: '#3b404b' }, g);
    svgEl('circle', { cx: 232, cy: 238, r: 40, fill: '#1c1e24', stroke: '#3b404b' }, g);
    this.stickDots = [];
    for (const c of CTLS) {
      let el: SVGElement;
      if (c.shape === 'trig') el = svgEl('rect', { class: 'ctl', x: c.x - 34, y: c.y - 14, width: 68, height: 26, rx: 10 }, g);
      else if (c.shape === 'bump') el = svgEl('rect', { class: 'ctl', x: c.x - 44, y: c.y - 9, width: 88, height: 18, rx: 8 }, g);
      else if (c.shape === 'stick') el = svgEl('circle', { class: 'ctl', cx: c.x, cy: c.y, r: 24 }, g);
      else if (c.shape === 'dpad') el = svgEl('rect', { class: 'ctl', x: c.x - 12, y: c.y - 12, width: 24, height: 24, rx: 4 }, g);
      else if (c.shape === 'pill') el = svgEl('rect', { class: 'ctl', x: c.x - 14, y: c.y - 9, width: 28, height: 18, rx: 9 }, g);
      else el = svgEl('circle', { class: 'ctl', cx: c.x, cy: c.y, r: c.idx === 16 ? 16 : 17 }, g);
      this.ctlEls.set(c.idx, el);
      const glyph = c.glyph ?? ({ u: '▲', d: '▼', l: '◀', r: '▶' } as Record<string, string>)[c.dir!];
      const t = svgEl('text', { class: 'glyph', x: c.x, y: c.y }, g);
      t.textContent = glyph;
      if (c.shape === 'stick') { const d = svgEl('circle', { class: 'stickdot', cx: c.x, cy: c.y, r: 5 }, g); this.stickDots.push(d); }
    }
    // callouts
    const m = this.input.pad;
    const entries: { anchor: [number, number]; label: string; sub: string }[] = [];
    const byIdx = new Map<number, string[]>();
    for (const [act, idx] of Object.entries(m.buttons) as [Action, number][]) {
      if (!byIdx.has(idx)) byIdx.set(idx, []);
      byIdx.get(idx)!.push(ACTION_LABELS[act]);
    }
    if (m.throttle.kind === 'button') byIdx.set(m.throttle.index, [...(byIdx.get(m.throttle.index) ?? []), 'THROTTLE']);
    if (m.brake.kind === 'button') byIdx.set(m.brake.index, [...(byIdx.get(m.brake.index) ?? []), 'BRAKE']);
    for (const c of CTLS) {
      const labels = byIdx.get(c.idx);
      if (labels) entries.push({ anchor: [c.x, c.y], label: labels.join(' / '), sub: c.name });
    }
    entries.push({ anchor: [180, 160], label: `STEERING${m.steer.invert ? ' (inverted)' : ''}`, sub: `Left stick (axis ${m.steer.index})` });
    entries.push({ anchor: [372, 238], label: 'LOOK AROUND', sub: 'Right stick' });
    const left = entries.filter((e) => e.anchor[0] < 300).sort((a, b) => a.anchor[1] - b.anchor[1]);
    const right = entries.filter((e) => e.anchor[0] >= 300).sort((a, b) => a.anchor[1] - b.anchor[1]);
    const place = (list: typeof entries, side: number) => {
      const n = list.length;
      list.forEach((e, i) => {
        const y = 22 + (i + 0.5) * (360 / Math.max(n, 1));
        const x = side < 0 ? 12 : 888;
        const ax = e.anchor[0] + OX, ay = e.anchor[1] + OY;
        const lx = side < 0 ? 150 : 750;
        svgEl('line', { x1: ax, y1: ay, x2: lx, y2: y }, svg);
        svgEl('line', { x1: lx, y1: y, x2: side < 0 ? 140 : 760, y2: y }, svg);
        const t = svgEl('text', { x, y: y - 3, 'text-anchor': side < 0 ? 'start' : 'end' }, svg);
        t.textContent = e.label;
        const t2 = svgEl('text', { class: 'sm', x, y: y + 12, 'text-anchor': side < 0 ? 'start' : 'end' }, svg);
        t2.textContent = e.sub;
      });
    };
    place(left, -1); place(right, 1);
  }

  private buildMapTable() {
    const tb = $('maptable');
    tb.innerHTML = '';
    const m = this.input.pad;
    const row = (label: string, cur: string, onRebind: () => void) => {
      const r = document.createElement('div');
      r.className = 'maprow';
      r.innerHTML = `<span>${label}</span><span class="b">${cur}</span>`;
      const b = document.createElement('button');
      b.textContent = 'REBIND';
      b.onclick = onRebind;
      r.appendChild(b);
      tb.appendChild(r);
    };
    row('Steering', `Axis ${m.steer.index}`, () => this.capture('Move the stick LEFT/RIGHT', (b) => { if (b.kind === 'axis') m.steer.index = b.index; }));
    row('Throttle', bindName(m.throttle), () => this.capture('Pull / press THROTTLE', (b) => { m.throttle = b; }));
    row('Brake', bindName(m.brake), () => this.capture('Pull / press BRAKE', (b) => { m.brake = b; }));
    const acts: Action[] = ['upshift', 'downshift', 'overtake', 'aero', 'limiter', 'radio', 'neutral', 'page', 'selPrev', 'selNext', 'inc', 'dec', 'pause', 'reset', 'box', 'drink', 'mark'];
    for (const a of acts) {
      const idx = m.buttons[a];
      row(ACTION_LABELS[a], idx == null ? '—' : BUTTON_NAMES[idx] ?? `Button ${idx}`, () => this.capture(`Press a button for: ${ACTION_LABELS[a]}`, (b) => {
        if (b.kind !== 'button') return;
        for (const k of Object.keys(m.buttons) as Action[]) if (m.buttons[k] === b.index && k !== a) delete m.buttons[k];
        m.buttons[a] = b.index;
      }));
    }
  }

  private capture(title: string, apply: (b: PadBind) => void) {
    if (!this.input.getPad()) { alert('Connect a controller and press any button first.'); return; }
    $('cap-title').textContent = title;
    this.show('capture');
    this.input.captureNext((b) => {
      apply(b);
      this.input.savePad();
      this.hide('capture');
      this.buildMapTable();
      this.drawPadSvg();
    });
  }

  private buildKeyboard() {
    const kb = $('kbgrid');
    const rows: [string, string][] = [
      ['Throttle', 'W / ↑'], ['Brake', 'S / ↓'], ['Steer', 'A D / ← →'], ['Look back', 'C (hold)'],
    ];
    const names: Record<string, string> = { ShiftRight: 'Right Shift', ControlRight: 'Right Ctrl', BracketLeft: '[', BracketRight: ']', Equal: '=', Minus: '−', NumpadAdd: 'Num +', NumpadSubtract: 'Num −', Escape: 'Esc', Backspace: 'Backspace', Space: 'Space', Tab: 'Tab' };
    const grouped = new Map<string, string[]>();
    for (const [code, act] of Object.entries(KEYMAP)) {
      const n = names[code] ?? code.replace('Key', '').replace('Digit', '');
      const l = ACTION_LABELS[act];
      grouped.set(l, [...(grouped.get(l) ?? []), n]);
    }
    for (const [l, ks] of grouped) rows.push([l, ks.join(' / ')]);
    kb.innerHTML = rows.map(([a, k]) => `<div class="kbrow"><span>${a}</span><span>${k.split(' / ').map((x) => `<kbd>${x}</kbd>`).join(' ')}</span></div>`).join('');
  }

  // live controller tester
  updateControlsScreen() {
    if (!this.isOpen('controls')) return;
    const p = this.input.getPad();
    if (!p) return;
    for (const [idx, el] of this.ctlEls) el.classList.toggle('on', (p.buttons[idx]?.value ?? 0) > 0.3);
    const ax = p.axes;
    const sticks: [number, number, number, number][] = [[180, 160, ax[0] ?? 0, ax[1] ?? 0], [372, 238, ax[2] ?? 0, ax[3] ?? 0]];
    sticks.forEach(([x, y, a, b], i) => { this.stickDots[i]?.setAttribute('cx', String(x + a * 18)); this.stickDots[i]?.setAttribute('cy', String(y + b * 18)); });
    const m = this.input.pad;
    let s = ax[m.steer.index] ?? 0; if (m.steer.invert) s = -s;
    const st = $('lv-steer');
    st.style.left = s < 0 ? `${50 + s * 50}%` : '50%';
    st.style.width = `${Math.abs(s) * 50}%`;
    $('lv-thr').style.width = `${this.input.readBind(p, m.throttle) * 100}%`;
    $('lv-brk').style.width = `${this.input.readBind(p, m.brake) * 100}%`;
  }

  // ---------------- settings ----------------
  private buildSettings() {
    const bind = (id: string, key: keyof Settings, fmtv?: (v: number) => string) => {
      const el = $<HTMLInputElement>(id);
      const ev = el.type === 'checkbox' ? 'onchange' : 'oninput';
      (el as unknown as Record<string, unknown>)[ev] = () => {
        const v = el.type === 'checkbox' ? el.checked : el.tagName === 'SELECT' ? el.value : +el.value;
        (this.settings as unknown as Record<string, unknown>)[key] = v;
        if (fmtv) $(`${id}-v`).textContent = fmtv(+el.value);
        this.save();
        this.onSettings?.(this.settings);
      };
    };
    bind('s-steer', 'steeringAssist', (v) => `${Math.round(v * 100)}%`);
    bind('s-stab', 'stability'); bind('s-tc', 'tc'); bind('s-abs', 'abs'); bind('s-auto', 'autoShift');
    bind('s-fov', 'fov', (v) => `${v}°`);
    bind('s-head', 'head', (v) => `${Math.round(v * 100)}%`);
    bind('s-shake', 'shake', (v) => `${Math.round(v * 100)}%`);
    bind('s-quality', 'quality');
    bind('s-hud', 'miniHud'); bind('s-map', 'map');
    bind('s-vol', 'volume', (v) => `${Math.round(v * 100)}%`);
    bind('s-voice', 'voice'); bind('s-rumble', 'rumble');
    bind('s-touch', 'touch'); bind('s-tsens', 'touchSens', (v) => `${v.toFixed(1)}×`);
    const tilt = $<HTMLInputElement>('s-tilt');
    tilt.onchange = async () => {
      if (tilt.checked) {
        const DOE = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
        if (DOE.requestPermission) { try { if ((await DOE.requestPermission()) !== 'granted') tilt.checked = false; } catch { tilt.checked = false; } }
      }
      this.settings.tilt = tilt.checked; this.save(); this.onSettings?.(this.settings);
    };
  }

  loadSettingsForm() {
    const s = this.settings;
    const set = (id: string, v: number | boolean | string, f?: (v: number) => string) => {
      const el = $<HTMLInputElement>(id);
      if (el.type === 'checkbox') el.checked = !!v; else el.value = String(v);
      if (f) $(`${id}-v`).textContent = f(+v);
    };
    set('s-steer', s.steeringAssist, (v) => `${Math.round(v * 100)}%`);
    set('s-stab', s.stability); set('s-tc', s.tc); set('s-abs', s.abs); set('s-auto', s.autoShift);
    set('s-fov', s.fov, (v) => `${v}°`); set('s-head', s.head, (v) => `${Math.round(v * 100)}%`); set('s-shake', s.shake, (v) => `${Math.round(v * 100)}%`);
    set('s-quality', s.quality); set('s-hud', s.miniHud); set('s-map', s.map);
    set('s-vol', s.volume, (v) => `${Math.round(v * 100)}%`); set('s-voice', s.voice); set('s-rumble', s.rumble);
    set('s-touch', s.touch); set('s-tilt', s.tilt); set('s-tsens', s.touchSens, (v) => `${v.toFixed(1)}×`);
  }

  // ---------------- touch overlay ----------------
  private buildTouch() {
    const ts = this.touchState;
    const steerZone = $('t-steer');
    let sid: number | null = null, sx0 = 0;
    steerZone.addEventListener('pointerdown', (e) => { sid = e.pointerId; sx0 = e.clientX; steerZone.setPointerCapture(e.pointerId); ts.active = true; this.input.lastSource = 'touch'; });
    steerZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== sid || this.settings.tilt) return;
      const range = Math.min(innerWidth * 0.16, 160) / this.settings.touchSens;
      ts.steerTarget = Math.max(-1, Math.min(1, (e.clientX - sx0) / range));
    });
    const endSteer = (e: PointerEvent) => { if (e.pointerId === sid) { sid = null; ts.steerTarget = 0; } };
    steerZone.addEventListener('pointerup', endSteer);
    steerZone.addEventListener('pointercancel', endSteer);
    const pedal = (id: string, key: 'thrT' | 'brkT') => {
      const el = $(id);
      const on = (e: PointerEvent) => { e.preventDefault(); el.setPointerCapture(e.pointerId); ts[key] = 1; ts.active = true; this.input.lastSource = 'touch'; el.classList.add('on'); };
      const off = () => { ts[key] = 0; el.classList.remove('on'); };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointercancel', off);
    };
    pedal('t-thr', 'thrT'); pedal('t-brake', 'brkT');
    const tap = (id: string, a: Action) => {
      const el = $(id);
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); this.input.fire(a); el.classList.add('on'); this.input.lastSource = 'touch'; ts.active = true; });
      el.addEventListener('pointerup', () => el.classList.remove('on'));
      el.addEventListener('pointercancel', () => el.classList.remove('on'));
    };
    tap('t-up', 'upshift'); tap('t-down', 'downshift'); tap('t-pause', 'pause');
    document.querySelectorAll<HTMLButtonElement>('#t-pedals .tbtns button').forEach((b) => {
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); this.input.fire(b.dataset.act as Action); ts.active = true; });
    });
    addEventListener('deviceorientation', (e) => {
      if (!this.settings.tilt || e.beta == null) return;
      const ang = (screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 90) as number;
      const v = ang === 90 ? e.beta : ang === 270 || ang === -90 ? -e.beta : (e.gamma ?? 0);
      this.tilt = Math.max(-1, Math.min(1, v / (32 / this.settings.touchSens)));
    });
  }

  updateTouch(dt: number) {
    const ts = this.touchState;
    if (this.settings.tilt) ts.steerTarget = this.tilt;
    ts.steer += (ts.steerTarget - ts.steer) * Math.min(1, dt * 14);
    ts.thr += Math.max(-6 * dt, Math.min(3.5 * dt, ts.thrT - ts.thr));
    ts.brk += Math.max(-8 * dt, Math.min(7 * dt, ts.brkT - ts.brk));
    $('t-knob').style.transform = `translateX(${ts.steer * 100}%) translateX(${ts.steer * 40}px)`;
    this.input.touch.active = ts.active && this.input.lastSource === 'touch';
    this.input.touch.steer = ts.steer; this.input.touch.throttle = ts.thr; this.input.touch.brake = ts.brk;
  }
}

export function fmt(t: number) {
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(3).padStart(6, '0')}`;
}

export function accentFor(t: Team) {
  return t.ui;
}
