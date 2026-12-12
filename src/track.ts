// Track geometry: a fictional ~5 km circuit, built from a closed centripetal
// Catmull-Rom spline, resampled at a fixed arc-length step. Pure math, no three.js,
// so the physics can be tested headlessly.

export const TRACK_NAME = 'Circuit Veloce';
export const HALF_WIDTH = 7.5; // m (15 m wide track)
export const KERB_WIDTH = 1.4;
export const WALL_DIST = 26; // m from centreline
export const STEP = 2; // m between samples

// Control points (x, z) in metres. Car starts on the main straight heading +x.
const CP: [number, number][] = [
  [-240, 0], [150, 0], [560, 0], [880, 0], [990, 40], [1010, 160], [930, 240], [760, 262],
  [640, 330], [640, 470], [760, 560], [990, 600], [1150, 690], [1140, 850], [960, 890],
  [560, 870], [120, 850], [-160, 820], [-270, 710], [-230, 570], [-90, 500], [-90, 360],
  [-260, 290], [-420, 190], [-440, 60], [-360, 4],
];

export interface TrackData {
  n: number;
  length: number;
  px: Float32Array; pz: Float32Array; // centre
  tx: Float32Array; tz: Float32Array; // unit tangent
  k: Float32Array; // signed curvature (+ = right turn)
  kerbL: Uint8Array; kerbR: Uint8Array; // kerb present on left / right edge
  runoff: Uint8Array; // 1 = gravel trap region (corner), 0 = grass
  brakeBoards: { i: number; dist: number; side: number }[];
  startIndex: number;
  sectors: number[]; // sample indices of sector lines (S1 end, S2 end)
}

function catmull(p0: number[], p1: number[], p2: number[], p3: number[], t: number): [number, number] {
  // centripetal Catmull-Rom (alpha 0.5)
  const d = (a: number[], b: number[]) => Math.max(1e-4, Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]), 0.5));
  const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const tt = t1 + (t2 - t1) * t;
  const out: [number, number] = [0, 0];
  for (let c = 0; c < 2; c++) {
    const A1 = ((t1 - tt) / (t1 - t0)) * p0[c] + ((tt - t0) / (t1 - t0)) * p1[c];
    const A2 = ((t2 - tt) / (t2 - t1)) * p1[c] + ((tt - t1) / (t2 - t1)) * p2[c];
    const A3 = ((t3 - tt) / (t3 - t2)) * p2[c] + ((tt - t2) / (t3 - t2)) * p3[c];
    const B1 = ((t2 - tt) / (t2 - t0)) * A1 + ((tt - t0) / (t2 - t0)) * A2;
    const B2 = ((t3 - tt) / (t3 - t1)) * A2 + ((tt - t1) / (t3 - t1)) * A3;
    out[c] = ((t2 - tt) / (t2 - t1)) * B1 + ((tt - t1) / (t2 - t1)) * B2;
  }
  return out;
}

export function buildTrack(): TrackData {
  // dense sampling
  const dense: [number, number][] = [];
  const N = CP.length;
  const SUB = 400;
  for (let i = 0; i < N; i++) {
    const p0 = CP[(i - 1 + N) % N], p1 = CP[i], p2 = CP[(i + 1) % N], p3 = CP[(i + 2) % N];
    for (let s = 0; s < SUB; s++) dense.push(catmull(p0, p1, p2, p3, s / SUB));
  }
  // cumulative length
  const cum = new Float64Array(dense.length + 1);
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1], b = dense[i % dense.length];
    cum[i] = cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const total = cum[dense.length];
  const n = Math.floor(total / STEP);
  const length = n * STEP;
  const px = new Float32Array(n), pz = new Float32Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = (i / n) * total;
    while (cum[j + 1] < s) j++;
    const f = (s - cum[j]) / (cum[j + 1] - cum[j]);
    const a = dense[j], b = dense[(j + 1) % dense.length];
    px[i] = a[0] + (b[0] - a[0]) * f;
    pz[i] = a[1] + (b[1] - a[1]) * f;
  }
  const tx = new Float32Array(n), tz = new Float32Array(n), k = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = (i - 1 + n) % n, b = (i + 1) % n;
    const dx = px[b] - px[a], dz = pz[b] - pz[a];
    const l = Math.hypot(dx, dz);
    tx[i] = dx / l; tz[i] = dz / l;
  }
  for (let i = 0; i < n; i++) {
    // curvature over a ±3 sample window, smoothed
    const a = (i - 3 + n) % n, b = (i + 3) % n;
    const ang1 = Math.atan2(tz[a], tx[a]), ang2 = Math.atan2(tz[b], tx[b]);
    let d = ang2 - ang1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    k[i] = d / (6 * STEP);
  }
  const ks = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let o = -4; o <= 4; o++) s += k[(i + o + n) % n];
    ks[i] = s / 9;
  }
  // kerbs: inside of corners, plus outside on exits, where curvature is meaningful
  const kerbL = new Uint8Array(n), kerbR = new Uint8Array(n), runoff = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const c = ks[i];
    if (Math.abs(c) > 1 / 320) {
      // right turn (c>0): inside is right edge
      if (c > 0) kerbR[i] = 1; else kerbL[i] = 1;
      for (let o = 0; o < 18; o++) {
        const ii = (i + o) % n;
        if (c > 0) kerbL[ii] = 1; else kerbR[ii] = 1;
      }
      for (let o = -40; o < 40; o++) runoff[(i + o + n) % n] = 1;
    }
  }
  // braking boards: before corners following long low-curvature stretches
  const brakeBoards: { i: number; dist: number; side: number }[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ks[(i - 1 + n) % n];
    if (Math.abs(ks[i]) > 1 / 150 && Math.abs(prev) <= 1 / 150) {
      let mx = 0;
      for (let o = 25; o < 150; o++) mx = Math.max(mx, Math.abs(ks[(i - o + n) % n]));
      if (mx < 1 / 300) {
        const side = ks[i] > 0 ? -1 : 1; // boards on the outside of the corner
        for (const dist of [100, 200, 300]) brakeBoards.push({ i: (i - Math.round(dist / STEP) + n) % n, dist, side });
      }
    }
  }
  return {
    n, length, px, pz, tx, tz, k: ks, kerbL, kerbR, runoff, brakeBoards,
    startIndex: 0,
    sectors: [Math.floor(n * 0.33), Math.floor(n * 0.68)],
  };
}

export interface TrackQuery { i: number; d: number; s: number }

// Nearest centreline sample to (x,z). `hint` = previous index for local search.
export function queryTrack(t: TrackData, x: number, z: number, hint: number): TrackQuery {
  let best = hint, bd = Infinity;
  const search = (from: number, count: number) => {
    for (let o = 0; o < count; o++) {
      const i = (from + o + t.n) % t.n;
      const dx = x - t.px[i], dz = z - t.pz[i];
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = i; }
    }
  };
  search(hint - 40, 81);
  if (bd > 60 * 60) search(0, t.n);
  const i = best;
  const dx = x - t.px[i], dz = z - t.pz[i];
  // right normal = (-tz, tx)
  const d = dx * -t.tz[i] + dz * t.tx[i];
  const along = dx * t.tx[i] + dz * t.tz[i];
  return { i, d, s: i * STEP + along };
}
