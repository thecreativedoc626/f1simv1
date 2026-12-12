// Builds the 3D circuit: road, kerbs, run-off, barriers, catch fences, grandstands,
// start gantry with lights, braking boards, trees, sky and lighting.
import * as THREE from 'three';
import { TrackData, HALF_WIDTH, KERB_WIDTH, WALL_DIST, STEP } from './track';
import * as TX from './textures';

type Mask = (i: number) => boolean;

function ribbon(t: TrackData, a: number | ((i: number) => number), b: number | ((i: number) => number), y0: number, y1: number, mask: Mask | null, vScale: number, uSpan = 1): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const A = typeof a === 'number' ? () => a : a;
  const Bf = typeof b === 'number' ? () => b : b;
  let prev = -1;
  for (let k = 0; k <= t.n; k++) {
    const i = k % t.n;
    const on = !mask || mask(i);
    if (!on) { prev = -1; continue; }
    const nx = -t.tz[i], nz = t.tx[i];
    let oa = A(i), ob = Bf(i), ya = y0, yb = y1;
    if (oa > ob) { [oa, ob] = [ob, oa]; [ya, yb] = [yb, ya]; } // keep winding facing up
    const base = pos.length / 3;
    pos.push(t.px[i] + nx * oa, ya, t.pz[i] + nz * oa, t.px[i] + nx * ob, yb, t.pz[i] + nz * ob);
    const v = (k * STEP) / vScale;
    uv.push(0, v, uSpan, v);
    if (prev >= 0) idx.push(prev, prev + 1, base, prev + 1, base + 1, base);
    prev = base;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function wall(t: TrackData, off: number, h0: number, h1: number, vScale: number): THREE.BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let k = 0; k <= t.n; k++) {
    const i = k % t.n;
    const nx = -t.tz[i], nz = t.tx[i];
    const x = t.px[i] + nx * off, z = t.pz[i] + nz * off;
    const base = pos.length / 3;
    pos.push(x, h0, z, x, h1, z);
    const u = (k * STEP) / vScale;
    uv.push(u, 0, u, 1);
    if (k > 0) idx.push(base - 2, base, base - 1, base - 1, base, base + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface World {
  scene: THREE.Scene;
  sun: THREE.DirectionalLight;
  startLights: THREE.Mesh[][]; // 5 columns x 2 lamps
  setStartLights(n: number): void; // n lamps lit (0..5), -1 = all off (go)
}

export function buildWorld(t: TrackData, renderer: THREE.WebGLRenderer): World {
  const scene = new THREE.Scene();
  const skyCol = new THREE.Color('#9cc7ee');
  scene.background = skyCol;
  scene.fog = new THREE.Fog('#c3d8ea', 250, 2600);

  // ---------- sky dome ----------
  const skyGeo = new THREE.SphereGeometry(4000, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color('#3f7fcf') }, bottom: { value: new THREE.Color('#dbe8f3') }, sunDir: { value: new THREE.Vector3(0.4, 0.6, -0.5).normalize() } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform vec3 sunDir; varying vec3 vP;
      void main(){ float h = clamp(vP.y*1.4+0.05,0.0,1.0); vec3 c = mix(bottom, top, pow(h,0.7));
      float s = max(dot(vP, sunDir),0.0); c += vec3(1.0,0.9,0.7)*pow(s,400.0)*2.0 + vec3(1.0,0.85,0.6)*pow(s,8.0)*0.18;
      gl_FragColor = vec4(c,1.0); }`,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.renderOrder = -1;
  scene.add(sky);
  (scene as THREE.Scene & { sky?: THREE.Mesh }).sky = sky;

  // ---------- lights ----------
  scene.add(new THREE.HemisphereLight('#cfe3ff', '#4d5a3a', 0.9));
  const sun = new THREE.DirectionalLight('#fff3df', 2.6);
  sun.position.set(400, 600, -500);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -14; sc.right = 14; sc.top = 14; sc.bottom = -14; sc.near = 1; sc.far = 1500;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);
  scene.add(sun.target);

  // environment for reflections
  const pm = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(skyGeo.clone().scale(0.01, 0.01, 0.01), skyMat.clone()));
  const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#4d6b3a', side: THREE.DoubleSide }));
  ground.position.y = -2;
  envScene.add(ground);
  scene.environment = pm.fromScene(envScene, 0.02).texture;
  scene.environmentIntensity = 0.7;

  // ---------- ground ----------
  const grassT = TX.grassTexture();
  grassT.repeat.set(400, 400);
  const groundMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2),
    new THREE.MeshStandardMaterial({ map: grassT, roughness: 0.95 }),
  );
  groundMesh.position.set(400, -0.02, 450);
  groundMesh.receiveShadow = true;
  scene.add(groundMesh);

  // ---------- road ----------
  const asphalt = TX.asphaltTexture();
  const road = new THREE.Mesh(
    ribbon(t, -HALF_WIDTH - 0.2, HALF_WIDTH + 0.2, 0.0, 0.0, null, 14),
    new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.88, metalness: 0.0 }),
  );
  road.receiveShadow = true;
  scene.add(road);
  // white lines
  const lineMat = new THREE.MeshStandardMaterial({ color: '#f2f2f2', roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2 });
  for (const s of [-1, 1]) {
    const m = new THREE.Mesh(ribbon(t, s * (HALF_WIDTH - 0.05), s * (HALF_WIDTH - 0.3), 0.012, 0.012, null, 10), lineMat);
    m.receiveShadow = true;
    scene.add(m);
  }
  // kerbs (slightly raised, sloped)
  const kerbT = TX.kerbTexture();
  const kerbMat = new THREE.MeshStandardMaterial({ map: kerbT, roughness: 0.55 });
  const kL = new THREE.Mesh(ribbon(t, -HALF_WIDTH - KERB_WIDTH, -HALF_WIDTH, 0.015, 0.06, (i) => !!t.kerbL[i], 4), kerbMat);
  const kR = new THREE.Mesh(ribbon(t, HALF_WIDTH, HALF_WIDTH + KERB_WIDTH, 0.06, 0.015, (i) => !!t.kerbR[i], 4), kerbMat);
  kL.receiveShadow = kR.receiveShadow = true;
  scene.add(kL, kR);
  // run-off: gravel on corner sections, asphalt run-off strip elsewhere
  const gravelT = TX.gravelTexture();
  const gravelMat = new THREE.MeshStandardMaterial({ map: gravelT, roughness: 1 });
  const runAsMat = new THREE.MeshStandardMaterial({ map: asphalt, color: '#a8a8aa', roughness: 0.9 });
  for (const s of [-1, 1]) {
    const g = ribbon(t, s * (HALF_WIDTH + KERB_WIDTH - 0.01), s * (WALL_DIST - 2), 0.005, 0.005, (i) => !!t.runoff[i], 6);
    const g2 = ribbon(t, s * (HALF_WIDTH + 0.15), s * (HALF_WIDTH + 3.5), 0.004, 0.004, (i) => !t.runoff[i], 14);
    const gm = new THREE.Mesh(g, gravelMat); gm.receiveShadow = true;
    const am = new THREE.Mesh(g2, runAsMat); am.receiveShadow = true;
    scene.add(gm, am);
  }
  // barriers
  const barT = TX.barrierTexture();
  const advT = TX.advertTexture();
  const barMat = new THREE.MeshStandardMaterial({ map: barT, roughness: 0.7, side: THREE.DoubleSide });
  const advMat = new THREE.MeshStandardMaterial({ map: advT, roughness: 0.6, side: THREE.DoubleSide });
  const fenceT = TX.fenceTexture();
  const fenceMat = new THREE.MeshStandardMaterial({ map: fenceT, transparent: true, alphaTest: 0.25, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6 });
  for (const s of [-1, 1]) {
    const w = new THREE.Mesh(wall(t, s * WALL_DIST, 0, 0.9, 4), barMat);
    const adv = new THREE.Mesh(wall(t, s * (WALL_DIST + 0.05), 0.9, 1.7, 64), advMat);
    const fence = new THREE.Mesh(wall(t, s * (WALL_DIST + 0.3), 1.7, 4.8, 3), fenceMat);
    (fence.material as THREE.MeshStandardMaterial).map!.repeat.set(1, 1);
    w.castShadow = true;
    scene.add(w, adv, fence);
  }
  // fence posts (instanced)
  const postGeo = new THREE.CylinderGeometry(0.05, 0.05, 4.8, 6);
  postGeo.translate(0, 2.4, 0);
  const postsPer = Math.floor(t.n / 6);
  const posts = new THREE.InstancedMesh(postGeo, new THREE.MeshStandardMaterial({ color: '#888c90', metalness: 0.7, roughness: 0.4 }), postsPer * 2);
  const m4 = new THREE.Matrix4();
  let pi = 0;
  for (let k = 0; k < postsPer; k++) {
    const i = k * 6;
    for (const s of [-1, 1]) {
      m4.makeTranslation(t.px[i] - t.tz[i] * s * (WALL_DIST + 0.35), 0, t.pz[i] + t.tx[i] * s * (WALL_DIST + 0.35));
      posts.setMatrixAt(pi++, m4);
    }
  }
  scene.add(posts);

  // ---------- start/finish line + grid boxes ----------
  const si = t.startIndex;
  const chk = TX.checkerTexture();
  chk.repeat.set(HALF_WIDTH * 2 / 1, 1);
  const lineGeo = new THREE.PlaneGeometry(HALF_WIDTH * 2, 1.2).rotateX(-Math.PI / 2);
  const finish = new THREE.Mesh(lineGeo, new THREE.MeshStandardMaterial({ map: chk, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3 }));
  finish.position.set(t.px[si], 0.014, t.pz[si]);
  finish.rotation.y = -Math.atan2(t.tz[si], t.tx[si]) + Math.PI / 2;
  finish.receiveShadow = true;
  scene.add(finish);
  const gridMat = new THREE.MeshStandardMaterial({ color: '#f0f0f0', roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -3 });
  for (let slot = 0; slot < 10; slot++) {
    const back = 12 + slot * 8 - 2.6;
    const i = (si - Math.round(back / STEP) + t.n) % t.n;
    const side = slot % 2 === 0 ? -2.5 : 2.5;
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.2).rotateX(-Math.PI / 2), gridMat);
    bar.position.set(t.px[i] - t.tz[i] * side, 0.014, t.pz[i] + t.tx[i] * side);
    bar.rotation.y = -Math.atan2(t.tz[i], t.tx[i]) + Math.PI / 2;
    scene.add(bar);
  }

  // ---------- start gantry with lights ----------
  const gantry = new THREE.Group();
  const steel = new THREE.MeshStandardMaterial({ color: '#2b2d31', metalness: 0.6, roughness: 0.4 });
  const span = HALF_WIDTH * 2 + 8;
  const beam = new THREE.Mesh(new THREE.BoxGeometry(span, 1.4, 0.8), steel);
  beam.position.y = 7.2;
  gantry.add(beam);
  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.7, 7.9, 0.7), steel);
    leg.position.set(s * span / 2, 3.95, 0);
    gantry.add(leg);
  }
  const lamps: THREE.Mesh[][] = [];
  const housing = new THREE.MeshStandardMaterial({ color: '#0c0c0c', roughness: 0.5 });
  for (let c = 0; c < 5; c++) {
    const col: THREE.Mesh[] = [];
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.8, 0.4), housing);
    box.position.set((c - 2) * 1.2, 7.2, 0.6);
    gantry.add(box);
    for (let r = 0; r < 2; r++) {
      const lamp = new THREE.Mesh(new THREE.CircleGeometry(0.28, 20), new THREE.MeshStandardMaterial({ color: '#220000', emissive: '#ff0000', emissiveIntensity: 0 }));
      lamp.position.set((c - 2) * 1.2, 7.55 - r * 0.7, 0.81);
      gantry.add(lamp);
      col.push(lamp);
    }
    lamps.push(col);
  }
  const fwdAng = Math.atan2(t.tz[si], t.tx[si]);
  gantry.position.set(t.px[si], 0, t.pz[si]);
  gantry.rotation.y = -fwdAng - Math.PI / 2;
  scene.add(gantry);

  // ---------- grandstands & pit building along the main straight ----------
  const crowdT = TX.crowdTexture();
  const standMat = new THREE.MeshStandardMaterial({ map: crowdT, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: '#d9dde2', roughness: 0.6, metalness: 0.3 });
  const standGeo = new THREE.BoxGeometry(60, 1, 14);
  for (const [off, side, len] of [[-180, 1, 3], [60, 1, 4], [-60, -1, 2]] as [number, number, number][]) {
    for (let k = 0; k < len; k++) {
      const d = off + k * 62;
      const i = ((si + Math.round(d / STEP)) % t.n + t.n) % t.n;
      const nx = -t.tz[i], nz = t.tx[i];
      const ang = Math.atan2(t.tz[i], t.tx[i]);
      const g = new THREE.Group();
      // raked seating: tilted slab
      const seats = new THREE.Mesh(new THREE.PlaneGeometry(60, 16), standMat);
      seats.rotation.x = -Math.PI / 2 + 0.6;
      seats.position.set(0, 5.5, 0);
      const back = new THREE.Mesh(new THREE.BoxGeometry(60, 12, 0.5), roofMat);
      back.position.set(0, 6, -6.8);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(60, 0.4, 16), roofMat);
      roof.position.set(0, 13, -1);
      roof.rotation.x = 0.06;
      const base = new THREE.Mesh(standGeo, roofMat);
      base.position.y = 0.5;
      g.add(seats, back, roof, base);
      g.position.set(t.px[i] + nx * side * (WALL_DIST + 12), 0, t.pz[i] + nz * side * (WALL_DIST + 12));
      g.rotation.y = side > 0 ? Math.PI - ang : -ang;
      scene.add(g);
    }
  }
  // pit building (left side of main straight)
  {
    const i = (si + 40) % t.n;
    const nx = -t.tz[i], nz = t.tx[i];
    const pit = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(320, 9, 18), new THREE.MeshStandardMaterial({ color: '#e6e8eb', roughness: 0.5, metalness: 0.2 }));
    body.position.y = 4.5;
    const glass = new THREE.Mesh(new THREE.BoxGeometry(320, 3, 18.2), new THREE.MeshStandardMaterial({ color: '#1b2a3a', roughness: 0.05, metalness: 0.9 }));
    glass.position.y = 7;
    const doors = new THREE.Mesh(new THREE.PlaneGeometry(320, 4.5), new THREE.MeshStandardMaterial({ map: TX.advertTexture(), roughness: 0.6 }));
    doors.position.set(0, 2.3, 9.05);
    pit.add(body, glass, doors);
    pit.position.set(t.px[i] - nx * (WALL_DIST + 30), 0, t.pz[i] - nz * (WALL_DIST + 30));
    pit.rotation.y = -Math.atan2(t.tz[i], t.tx[i]);
    scene.add(pit);
  }

  // ---------- braking boards ----------
  for (const b of t.brakeBoards) {
    const i = b.i;
    const mat = new THREE.MeshStandardMaterial({ map: TX.boardTexture(String(b.dist)), roughness: 0.6 });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6), mat);
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.2, 0.12), steel);
    const g = new THREE.Group();
    board.position.y = 2.4;
    pole.position.y = 1.1;
    g.add(board, pole);
    const off = b.side * (HALF_WIDTH + 5);
    g.position.set(t.px[i] - t.tz[i] * off, 0, t.pz[i] + t.tx[i] * off);
    g.rotation.y = Math.atan2(-t.tx[i], -t.tz[i]);
    scene.add(g);
  }

  // ---------- trees & hills ----------
  const occ = new Set<string>();
  const cell = 20;
  for (let i = 0; i < t.n; i += 2) {
    const cx = Math.floor(t.px[i] / cell), cz = Math.floor(t.pz[i] / cell);
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) occ.add(`${cx + a},${cz + b}`);
  }
  const trunkGeo = new THREE.CylinderGeometry(0.25, 0.35, 3, 5); trunkGeo.translate(0, 1.5, 0);
  const leafGeo = new THREE.ConeGeometry(3, 9, 7); leafGeo.translate(0, 7.5, 0);
  const NT = 1400;
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: '#4a3424' }), NT);
  const leaves = new THREE.InstancedMesh(leafGeo, new THREE.MeshStandardMaterial({ color: '#2f5a2a', roughness: 0.9 }), NT);
  let placed = 0, tries = 0;
  let seed = 99;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const col = new THREE.Color();
  while (placed < NT && tries < 30000) {
    tries++;
    const x = -900 + rand() * 2600, z = -500 + rand() * 1900;
    if (occ.has(`${Math.floor(x / cell)},${Math.floor(z / cell)}`)) continue;
    const s = 0.7 + rand() * 0.9;
    m4.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rand() * 6), new THREE.Vector3(s, s * (0.8 + rand() * 0.5), s));
    trunks.setMatrixAt(placed, m4);
    leaves.setMatrixAt(placed, m4);
    leaves.setColorAt(placed, col.setHSL(0.27 + rand() * 0.07, 0.4 + rand() * 0.2, 0.18 + rand() * 0.1));
    placed++;
  }
  trunks.count = leaves.count = placed;
  scene.add(trunks, leaves);
  // distant hills ring
  const hillMat = new THREE.MeshStandardMaterial({ color: '#5d7a5a', roughness: 1, flatShading: true });
  for (let k = 0; k < 28; k++) {
    const a = (k / 28) * Math.PI * 2;
    const r = 2400 + rand() * 500;
    const h = new THREE.Mesh(new THREE.ConeGeometry(300 + rand() * 300, 150 + rand() * 260, 6), hillMat);
    h.position.set(400 + Math.cos(a) * r, 40, 450 + Math.sin(a) * r);
    scene.add(h);
  }

  function setStartLights(n: number) {
    lamps.forEach((colm, c) => colm.forEach((l) => {
      (l.material as THREE.MeshStandardMaterial).emissiveIntensity = n > c ? 4 : 0;
    }));
  }

  return { scene, sun, startLights: lamps, setStartLights };
}
