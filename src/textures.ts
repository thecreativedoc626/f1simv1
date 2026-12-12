// Procedural canvas textures (no external image assets).
import * as THREE from 'three';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function rnd(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

function tex(c: HTMLCanvasElement, repeat = true, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

export function asphaltTexture() {
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#4a4b4e';
  g.fillRect(0, 0, 512, 512);
  const r = rnd(7);
  const img = g.getImageData(0, 0, 512, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (r() - 0.5) * 38 + (r() < 0.02 ? 30 : 0);
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n + 1;
  }
  g.putImageData(img, 0, 0);
  // racing line rubber (u across track: 0..1 = left..right)
  const grd = g.createLinearGradient(0, 0, 512, 0);
  grd.addColorStop(0, 'rgba(0,0,0,0)');
  grd.addColorStop(0.35, 'rgba(10,10,12,0.25)');
  grd.addColorStop(0.5, 'rgba(10,10,12,0.32)');
  grd.addColorStop(0.65, 'rgba(10,10,12,0.25)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 512, 512);
  // repair patches / seams
  for (let i = 0; i < 4; i++) {
    g.fillStyle = `rgba(${r() < 0.5 ? '30,30,32' : '90,90,92'},0.18)`;
    g.fillRect(r() * 480, r() * 480, 30 + r() * 80, 20 + r() * 60);
  }
  return tex(c);
}

export function grassTexture() {
  const [c, g] = canvas(512, 512);
  g.fillStyle = '#3f7a2c';
  g.fillRect(0, 0, 512, 512);
  const r = rnd(3);
  for (let i = 0; i < 26000; i++) {
    const x = r() * 512, y = r() * 512;
    const v = r();
    g.fillStyle = v < 0.5 ? `rgba(30,70,22,${0.25 + r() * 0.3})` : `rgba(110,160,60,${0.15 + r() * 0.25})`;
    g.fillRect(x, y, 1 + r() * 2, 2 + r() * 4);
  }
  // mowing stripes
  for (let i = 0; i < 8; i++) {
    g.fillStyle = i % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.035)';
    g.fillRect(0, i * 64, 512, 64);
  }
  return tex(c);
}

export function gravelTexture() {
  const [c, g] = canvas(256, 256);
  g.fillStyle = '#b8a383';
  g.fillRect(0, 0, 256, 256);
  const r = rnd(11);
  for (let i = 0; i < 9000; i++) {
    const v = 120 + r() * 110;
    g.fillStyle = `rgb(${v},${v * 0.9},${v * 0.75})`;
    g.fillRect(r() * 256, r() * 256, 1 + r() * 2.5, 1 + r() * 2.5);
  }
  return tex(c);
}

export function kerbTexture() {
  const [c, g] = canvas(64, 256);
  for (let i = 0; i < 2; i++) {
    g.fillStyle = i === 0 ? '#d51e1e' : '#f3f3f3';
    g.fillRect(0, i * 128, 64, 128);
  }
  // ridges
  for (let y = 0; y < 256; y += 16) {
    g.fillStyle = 'rgba(0,0,0,0.12)';
    g.fillRect(0, y, 64, 3);
  }
  return tex(c);
}

export function carbonTexture() {
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#121314';
  g.fillRect(0, 0, 128, 128);
  const s = 8;
  for (let y = 0; y < 128; y += s) {
    for (let x = 0; x < 128; x += s) {
      const odd = ((x + y) / s) % 2 === 0;
      const grd = odd ? g.createLinearGradient(x, y, x + s, y) : g.createLinearGradient(x, y, x, y + s);
      grd.addColorStop(0, '#1b1c1e'); grd.addColorStop(0.5, '#2c2e31'); grd.addColorStop(1, '#16171a');
      g.fillStyle = grd;
      g.fillRect(x + 0.5, y + 0.5, s - 1, s - 1);
    }
  }
  return tex(c);
}

const BRANDS = ['VELOCE', 'APEX OIL', 'TURBO-X', 'NOVA TYRES', 'QUANTA', 'HELIX', 'STRATOS', 'PULSE ENERGY', 'ORBIT', 'GRIDLINE'];
const BRAND_COLS = [['#0b2b6b', '#ffffff'], ['#d10f1f', '#ffffff'], ['#111111', '#f6c400'], ['#ffffff', '#111111'], ['#00875a', '#ffffff'], ['#5b2bd6', '#ffffff']];

export function advertTexture() {
  const [c, g] = canvas(2048, 64);
  const w = 256;
  for (let i = 0; i < 8; i++) {
    const [bg, fg] = BRAND_COLS[i % BRAND_COLS.length];
    g.fillStyle = bg;
    g.fillRect(i * w, 0, w, 64);
    g.fillStyle = fg;
    g.font = 'bold 34px "F1Bold", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(BRANDS[(i * 3) % BRANDS.length], i * w + w / 2, 34);
  }
  return tex(c);
}

export function barrierTexture() {
  // TecPro style blocks: blue / white
  const [c, g] = canvas(256, 64);
  for (let i = 0; i < 4; i++) {
    g.fillStyle = i % 2 ? '#e9edf2' : '#1f4fa8';
    g.fillRect(i * 64, 0, 64, 64);
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.fillRect(i * 64, 0, 2, 64);
    g.fillRect(i * 64, 60, 64, 4);
  }
  return tex(c);
}

export function fenceTexture() {
  const [c, g] = canvas(64, 64);
  g.clearRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(200,205,210,0.75)';
  g.lineWidth = 1.5;
  for (let i = -64; i < 128; i += 10) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 64, 64); g.stroke();
    g.beginPath(); g.moveTo(i + 64, 0); g.lineTo(i, 64); g.stroke();
  }
  return tex(c);
}

export function crowdTexture() {
  const [c, g] = canvas(512, 128);
  g.fillStyle = '#2a2c33';
  g.fillRect(0, 0, 512, 128);
  const r = rnd(21);
  const cols = ['#e8e8e8', '#d32f2f', '#ff8000', '#1e88e5', '#fdd835', '#43a047', '#222', '#8e24aa', '#f48fb1'];
  for (let row = 0; row < 8; row++) {
    g.fillStyle = '#3a3d45';
    g.fillRect(0, row * 16 + 13, 512, 3);
    for (let x = 0; x < 512; x += 6) {
      if (r() < 0.15) continue;
      g.fillStyle = cols[Math.floor(r() * cols.length)];
      g.fillRect(x + r() * 2, row * 16 + 4, 4, 8);
      g.fillStyle = '#d7a77f';
      g.fillRect(x + 1 + r() * 2, row * 16 + 1, 3, 3);
    }
  }
  return tex(c);
}

export function boardTexture(text: string) {
  const [c, g] = canvas(128, 128);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = '#111';
  g.lineWidth = 6;
  g.strokeRect(4, 4, 120, 120);
  g.fillStyle = '#111';
  g.font = 'bold 56px "F1Bold", Arial';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 64, 68);
  return tex(c, false);
}

export function labelTexture(text: string, color = '#ffffff', w = 128, h = 32, size = 22) {
  const [c, g] = canvas(w, h);
  g.clearRect(0, 0, w, h);
  g.fillStyle = color;
  g.font = `${size}px "F1Bold", Arial`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 1);
  return tex(c, false);
}

export function checkerTexture() {
  const [c, g] = canvas(64, 64);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    g.fillStyle = (x + y) % 2 ? '#111' : '#f5f5f5';
    g.fillRect(x * 16, y * 16, 16, 16);
  }
  return tex(c);
}

export function tyreSidewallTexture(compound: 'S' | 'M' | 'H') {
  const [c, g] = canvas(512, 32);
  g.fillStyle = '#18181a';
  g.fillRect(0, 0, 512, 32);
  const col = compound === 'S' ? '#e10600' : compound === 'M' ? '#ffd12e' : '#f0f0f0';
  g.fillStyle = col;
  g.fillRect(0, 12, 512, 7);
  g.font = 'bold 12px "F1Bold", Arial';
  g.fillStyle = '#d9d9d9';
  for (let i = 0; i < 4; i++) g.fillText('NOVA  RACE', i * 128 + 20, 9);
  return tex(c);
}
