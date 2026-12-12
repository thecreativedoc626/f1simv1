// Steering-wheel display renderer (canvas → texture). Three pages + popups.
export interface DashState {
  page: number;
  gear: number;
  speed: number; // km/h
  rpm: number;
  lap: number;
  lapTime: number;
  lastLap: number | null;
  bestLap: number | null;
  delta: number | null;
  sectors: (number | null)[];
  sectorColors: string[];
  battery: number; // 0..1
  ers: number; // W
  fuel: number;
  bb: number; diff: number; eng: string; rech: string;
  tyreTemp: number[]; tyreWear: number[]; compound: string;
  aeroX: boolean; overtake: boolean; otAvailable: boolean;
  limiter: boolean; popup: { title: string; value: string; color?: string; t: number } | null;
  invalid: boolean;
  accent: string;
  time: number;
  selRotary: string;
}

// Older Safari (< 16) lacks CanvasRenderingContext2D.roundRect
const C2D = CanvasRenderingContext2D.prototype as unknown as Record<string, unknown>;
if (!C2D.roundRect) {
  C2D.roundRect = function (this: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
    this.moveTo(x + r, y); this.arcTo(x + w, y, x + w, y + h, r); this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r); this.arcTo(x, y, x + w, y, r); this.closePath();
  };
}

export function fmtTime(t: number | null): string {
  if (t == null || !isFinite(t)) return '-:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

function tyreColor(T: number) {
  if (T < 70) return '#2f6bff';
  if (T < 88) return '#29c7ff';
  if (T < 110) return '#1fd655';
  if (T < 122) return '#ffcc00';
  return '#ff3030';
}

export function drawDash(c: HTMLCanvasElement, s: DashState) {
  const g = c.getContext('2d')!;
  const W = c.width, H = c.height;
  g.fillStyle = '#05070a';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle';

  // ---------- full-screen popups ----------
  if (s.limiter && Math.floor(s.time * 4) % 2 === 0) {
    g.fillStyle = '#0a49ff';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.font = '64px F1Wide';
    g.fillText('PIT LIMITER', W / 2, H / 2 - 30);
    g.font = '90px F1Bold';
    g.fillText(`${Math.round(s.speed)}`, W / 2, H / 2 + 60);
    return;
  }
  if (s.popup && s.popup.t > 0) {
    g.fillStyle = s.popup.color ?? s.accent;
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#000';
    g.textAlign = 'center';
    g.font = '50px F1Wide';
    g.fillText(s.popup.title, W / 2, H / 2 - 62);
    g.font = '120px F1Bold';
    g.fillText(s.popup.value, W / 2, H / 2 + 46);
    return;
  }

  const panel = (x: number, y: number, w: number, h: number, col = '#11161d') => {
    g.fillStyle = col;
    g.beginPath();
    g.roundRect(x, y, w, h, 8);
    g.fill();
  };
  const label = (t: string, x: number, y: number, align: CanvasTextAlign = 'left', size = 18, col = '#8b96a5') => {
    g.fillStyle = col; g.font = `${size}px F1Regular`; g.textAlign = align; g.fillText(t, x, y);
  };
  const value = (t: string, x: number, y: number, align: CanvasTextAlign = 'left', size = 34, col = '#ffffff', font = 'F1Bold') => {
    g.fillStyle = col; g.font = `${size}px ${font}`; g.textAlign = align; g.fillText(t, x, y);
  };

  // top status bar
  g.fillStyle = s.accent;
  g.fillRect(0, 0, W, 6);
  label(`LAP ${s.lap}`, 14, 26, 'left', 20, '#cfd6df');
  label(`${['RACE', 'TIMING', 'TYRES/ERS'][s.page]}`, W / 2, 26, 'center', 18, s.accent);
  label(s.compound === 'S' ? 'SOFT' : s.compound === 'M' ? 'MEDIUM' : 'HARD', W - 14, 26, 'right', 18, s.compound === 'S' ? '#ff4040' : s.compound === 'M' ? '#ffd12e' : '#f0f0f0');

  if (s.page === 0) {
    // ---- gear ----
    panel(232, 44, 176, 200, '#0c1016');
    const gtxt = s.gear === 0 ? 'N' : String(s.gear);
    value(gtxt, 320, 150, 'center', 180, s.gear === 0 ? '#ffd400' : '#ffffff', 'F1Bold');
    // ---- speed ----
    panel(12, 44, 210, 92);
    label('KM/H', 24, 64, 'left', 16);
    value(String(Math.round(Math.max(0, s.speed))), 210, 104, 'right', 56);
    // ---- delta ----
    panel(12, 144, 210, 100, s.invalid ? '#4a0a0a' : '#11161d');
    label(s.invalid ? 'LAP DELETED' : 'DELTA', 24, 164, 'left', 16, s.invalid ? '#ff6b6b' : '#8b96a5');
    if (s.delta == null) value('+-.--', 210, 210, 'right', 46, '#8b96a5');
    else {
      const d = s.delta;
      value(`${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}`, 210, 210, 'right', 46, d <= 0 ? '#22e06b' : '#ff4646');
    }
    // ---- battery / ERS ----
    panel(418, 44, 210, 92);
    label('ERS', 430, 64, 'left', 16);
    const soc = Math.round(s.battery * 100);
    value(`${soc}%`, 616, 64, 'right', 22, '#fff');
    g.fillStyle = '#222a33';
    g.fillRect(430, 82, 186, 18);
    const bcol = s.overtake ? '#b400ff' : s.ers < -1000 ? '#1fd655' : '#00b4ff';
    g.fillStyle = bcol;
    g.fillRect(430, 82, 186 * s.battery, 18);
    // deploy / harvest bar
    const e = Math.max(-1, Math.min(1, s.ers / 350e3));
    g.fillStyle = '#222a33'; g.fillRect(430, 108, 186, 10);
    g.fillStyle = e >= 0 ? '#ffcc00' : '#1fd655';
    if (e >= 0) g.fillRect(523, 108, 93 * e, 10); else g.fillRect(523 + 93 * e, 108, -93 * e, 10);
    g.fillStyle = '#fff'; g.fillRect(522, 106, 2, 14);
    // ---- modes: aero + OT ----
    panel(418, 144, 100, 100, s.aeroX ? '#0e5a2a' : '#11161d');
    label('AERO', 468, 166, 'center', 16, s.aeroX ? '#c5ffd9' : '#8b96a5');
    value(s.aeroX ? 'X' : 'Z', 468, 212, 'center', 56, s.aeroX ? '#3dff86' : '#fff', 'F1Wide');
    panel(528, 144, 100, 100, s.overtake ? '#5b00a8' : '#11161d');
    label('OVERTAKE', 578, 166, 'center', 14, s.overtake ? '#f0d8ff' : '#8b96a5');
    value(s.overtake ? 'ON' : s.otAvailable ? 'RDY' : '—', 578, 212, 'center', s.overtake ? 46 : 34, s.overtake ? '#fff' : s.otAvailable ? '#d29cff' : '#566', 'F1Bold');
    // ---- bottom: settings ----
    const items: [string, string, string][] = [['BBAL', s.bb.toFixed(1), 'bb'], ['DIFF', String(s.diff), 'diff'], ['STRAT', s.eng, 'eng'], ['RECH', s.rech, 'rech']];
    items.forEach(([k, v, id], i) => {
      const x = 12 + i * 154;
      const sel = s.selRotary === id;
      panel(x, 254, 146, 74, sel ? '#1c2836' : '#0c1016');
      if (sel) { g.strokeStyle = s.accent; g.lineWidth = 3; g.beginPath(); g.roundRect(x + 1.5, 255.5, 143, 71, 8); g.stroke(); }
      label(k, x + 12, 274, 'left', 15);
      value(v, x + 134, 306, 'right', 30);
    });
    // tyre temperature pips in the gear panel corners
    const tp: [number, number][] = [[240, 54], [392, 54], [240, 226], [392, 226]];
    tp.forEach(([x, y], i) => {
      g.fillStyle = tyreColor(s.tyreTemp[i]);
      g.fillRect(x - 2, y - 2, 14, 18);
    });
  } else if (s.page === 1) {
    panel(12, 44, 616, 86);
    label('CURRENT', 28, 66, 'left', 16);
    value(fmtTime(s.lapTime), 28, 104, 'left', 44, s.invalid ? '#ff6b6b' : '#fff');
    label('DELTA', 612, 66, 'right', 16);
    value(s.delta == null ? '--' : `${s.delta >= 0 ? '+' : '−'}${Math.abs(s.delta).toFixed(3)}`, 612, 104, 'right', 40, s.delta == null ? '#8b96a5' : s.delta <= 0 ? '#22e06b' : '#ff4646');
    panel(12, 138, 302, 86);
    label('LAST', 28, 160, 'left', 16);
    value(fmtTime(s.lastLap), 28, 196, 'left', 36);
    panel(326, 138, 302, 86);
    label('BEST', 342, 160, 'left', 16, '#c58cff');
    value(fmtTime(s.bestLap), 342, 196, 'left', 36, '#d7b0ff');
    for (let i = 0; i < 3; i++) {
      const x = 12 + i * 208;
      panel(x, 232, 200, 96, '#0c1016');
      g.fillStyle = s.sectorColors[i] || '#333b45';
      g.fillRect(x, 232, 200, 6);
      label(`S${i + 1}`, x + 14, 258, 'left', 18);
      const v = s.sectors[i];
      value(v == null ? '--.---' : v.toFixed(3), x + 186, 298, 'right', 36);
    }
  } else {
    // tyres & energy
    const names = ['FL', 'FR', 'RL', 'RR'];
    const pos: [number, number][] = [[12, 44], [168, 44], [12, 190], [168, 190]];
    pos.forEach(([x, y], i) => {
      panel(x, y, 148, 138);
      g.fillStyle = tyreColor(s.tyreTemp[i]);
      g.fillRect(x, y, 10, 138);
      label(names[i], x + 22, y + 22, 'left', 16);
      value(`${Math.round(s.tyreTemp[i])}°`, x + 136, y + 64, 'right', 42);
      label('WEAR', x + 22, y + 108, 'left', 14);
      value(`${Math.round(s.tyreWear[i] * 100)}%`, x + 136, y + 108, 'right', 24, s.tyreWear[i] > 0.6 ? '#ff6b6b' : '#fff');
    });
    panel(328, 44, 300, 138);
    label('BATTERY', 344, 66, 'left', 16);
    value(`${(s.battery * 4).toFixed(2)} MJ`, 612, 110, 'right', 44);
    g.fillStyle = '#222a33'; g.fillRect(344, 140, 268, 20);
    g.fillStyle = s.overtake ? '#b400ff' : '#00b4ff'; g.fillRect(344, 140, 268 * s.battery, 20);
    panel(328, 190, 300, 138);
    label('FUEL', 344, 212, 'left', 16);
    value(`${s.fuel.toFixed(1)} KG`, 612, 256, 'right', 44);
    label(s.ers > 1000 ? `DEPLOY ${Math.round(s.ers / 1000)} kW` : s.ers < -1000 ? `HARVEST ${Math.round(-s.ers / 1000)} kW` : 'ERS IDLE', 344, 300, 'left', 18, s.ers > 1000 ? '#ffcc00' : s.ers < -1000 ? '#1fd655' : '#8b96a5');
  }
}
