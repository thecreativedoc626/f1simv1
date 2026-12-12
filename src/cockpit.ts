// 3D cockpit: monocoque, nose, halo, mirrors (live rear-view render), front wheels with
// suspension, rear end for mirrors, and the fully functional steering wheel.
// Car-local frame: +x right, +y up, -z forward. Origin on the ground under the driver.
import * as THREE from 'three';
import type { Team } from './teams';
import type { Compound } from './car';
import * as TX from './textures';
import type { Action } from './input';

// Loft a body from rounded-rectangle cross-sections along z.
interface Sec { z: number; w: number; h: number; y: number; r?: number }
function loft(secs: Sec[], seg = 10): THREE.BufferGeometry {
  const ring = (s: Sec) => {
    const pts: [number, number][] = [];
    const r = Math.min(s.r ?? 0.35, 0.49) * Math.min(s.w, s.h);
    const hw = s.w / 2, hh = s.h / 2;
    const corners: [number, number, number][] = [[hw - r, hh - r, 0], [-hw + r, hh - r, Math.PI / 2], [-hw + r, -hh + r, Math.PI], [hw - r, -hh + r, Math.PI * 1.5]];
    for (const [cx, cy, a0] of corners) {
      for (let k = 0; k <= seg; k++) {
        const a = a0 + (k / seg) * (Math.PI / 2);
        pts.push([cx + Math.cos(a) * r, s.y + cy + Math.sin(a) * r]);
      }
    }
    return pts;
  };
  const rings = secs.map(ring);
  const m = rings[0].length;
  const pos: number[] = [], idx: number[] = [], uv: number[] = [];
  secs.forEach((s, i) => {
    rings[i].forEach(([x, y], j) => { pos.push(x, y, s.z); uv.push(j / m, i / (secs.length - 1)); });
  });
  for (let i = 0; i < secs.length - 1; i++) {
    for (let j = 0; j < m; j++) {
      const a = i * m + j, b = i * m + ((j + 1) % m), c = (i + 1) * m + j, d = (i + 1) * m + ((j + 1) % m);
      idx.push(a, c, b, b, c, d);
    }
  }
  // caps
  const capIdx = (ri: number, flip: boolean) => {
    const center = pos.length / 3;
    const s = secs[ri];
    pos.push(0, s.y, s.z); uv.push(0.5, 0.5);
    for (let j = 0; j < m; j++) {
      const a = ri * m + j, b = ri * m + ((j + 1) % m);
      if (flip) idx.push(center, b, a); else idx.push(center, a, b);
    }
  };
  capIdx(0, secs[0].z > secs[secs.length - 1].z);
  capIdx(secs.length - 1, !(secs[0].z > secs[secs.length - 1].z));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function roundedRectShape(w: number, h: number, r: number, cx = 0, cy = 0) {
  const s = new THREE.Shape();
  const x = cx - w / 2, y = cy - h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

export interface WheelButton { mesh: THREE.Mesh; action: Action; press: number; baseZ: number }
export interface Rotary { mesh: THREE.Group; key: 'bb' | 'diff' | 'eng' | 'rech'; label: string; angle: number; target: number }

export class Cockpit {
  group = new THREE.Group(); // attached to car transform
  wheelPivot = new THREE.Group();
  wheel = new THREE.Group();
  screenTex: THREE.CanvasTexture;
  screenCanvas: HTMLCanvasElement;
  leds: THREE.Mesh[] = [];
  flagLeds: THREE.Mesh[] = [];
  buttons: WheelButton[] = [];
  rotaries: Rotary[] = [];
  paddleL!: THREE.Group; paddleR!: THREE.Group;
  frontWheels: THREE.Group[] = [];
  frontSpin: THREE.Group[] = [];
  rearSpin: THREE.Group[] = [];
  discs: THREE.MeshStandardMaterial[] = [];
  mirrorRT: THREE.WebGLRenderTarget;
  rearCams: THREE.PerspectiveCamera[] = [];
  bodyMat: THREE.MeshPhysicalMaterial;
  secMat: THREE.MeshPhysicalMaterial;
  accentMat: THREE.MeshStandardMaterial;
  carbonMat: THREE.MeshStandardMaterial;
  gripMat: THREE.MeshStandardMaterial;
  tyreSideMats: THREE.MeshStandardMaterial[] = [];
  rearWingFlap!: THREE.Mesh;
  frontWingFlap!: THREE.Group;
  private team: Team;
  private wheelShapeGroup = new THREE.Group();
  hitTargets: THREE.Object3D[] = [];

  constructor(team: Team, compound: Compound) {
    this.team = team;
    const carbonT = TX.carbonTexture();
    carbonT.repeat.set(6, 6);
    this.carbonMat = new THREE.MeshStandardMaterial({ map: carbonT, roughness: 0.35, metalness: 0.3, color: '#bbbbbb' });
    this.bodyMat = new THREE.MeshPhysicalMaterial({ color: team.primary, roughness: 0.38, metalness: 0.15, clearcoat: 0.8, clearcoatRoughness: 0.12, side: THREE.DoubleSide });
    this.secMat = new THREE.MeshPhysicalMaterial({ color: team.secondary, roughness: 0.35, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.1 });
    this.accentMat = new THREE.MeshStandardMaterial({ color: team.accent, roughness: 0.4 });
    this.gripMat = new THREE.MeshStandardMaterial({ color: team.grip, roughness: 0.95, metalness: 0 });

    this.buildBody();
    this.buildHalo();
    this.buildWheels(compound);
    this.buildRear();

    // mirrors
    this.mirrorRT = new THREE.WebGLRenderTarget(768, 128, { samples: 2 });
    for (const s of [-1, 1]) {
      const cam = new THREE.PerspectiveCamera(16, 3, 0.25, 1200);
      cam.position.set(s * 0.6, 0.76, -0.66);
      cam.rotation.order = 'YXZ';
      cam.rotation.y = Math.PI + s * 0.1;
      cam.rotation.x = -0.05;
      this.group.add(cam);
      this.rearCams.push(cam);
    }
    this.buildMirrors();

    // steering wheel
    this.screenCanvas = document.createElement('canvas');
    this.screenCanvas.width = 640; this.screenCanvas.height = 340;
    this.screenTex = new THREE.CanvasTexture(this.screenCanvas);
    this.screenTex.colorSpace = THREE.SRGBColorSpace;
    this.screenTex.anisotropy = 4;
    this.buildSteeringWheel();
    this.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  }

  // ---------------- body ----------------
  private buildBody() {
    const g = this.group;
    // front chassis: bulkhead in front of the wheel tapering into the nose
    const tub = new THREE.Mesh(loft([
      { z: -0.5, w: 0.68, h: 0.54, y: 0.41, r: 0.35 },
      { z: -0.8, w: 0.58, h: 0.52, y: 0.41, r: 0.4 },
      { z: -1.1, w: 0.46, h: 0.42, y: 0.37, r: 0.45 },
      { z: -1.6, w: 0.36, h: 0.32, y: 0.32, r: 0.45 },
      { z: -2.3, w: 0.28, h: 0.22, y: 0.26, r: 0.45 },
      { z: -2.95, w: 0.2, h: 0.14, y: 0.2, r: 0.45 },
      { z: -3.3, w: 0.14, h: 0.08, y: 0.16, r: 0.45 },
    ], 8), this.bodyMat);
    g.add(tub);
    // nose top stripe in secondary colour
    const stripe = new THREE.Mesh(loft([
      { z: -0.85, w: 0.12, h: 0.02, y: 0.672, r: 0.5 },
      { z: -1.1, w: 0.11, h: 0.02, y: 0.585, r: 0.5 },
      { z: -1.6, w: 0.09, h: 0.02, y: 0.475, r: 0.5 },
      { z: -2.3, w: 0.07, h: 0.02, y: 0.365, r: 0.5 },
      { z: -2.9, w: 0.05, h: 0.02, y: 0.27, r: 0.5 },
    ], 4), this.secMat);
    g.add(stripe);
    // open cockpit: side walls, floor/seat, rear bulkhead
    const padMat = new THREE.MeshStandardMaterial({ color: '#161618', roughness: 0.95 });
    for (const s of [-1, 1]) {
      const wallM = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.95), this.carbonMat);
      wallM.position.set(s * 0.37, 0.38, -0.03);
      g.add(wallM);
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.12, 0.45), padMat);
      pad.position.set(s * 0.29, 0.6, 0.2);
      g.add(pad);
    }
    const tunnel = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.5), new THREE.MeshStandardMaterial({ color: '#0b0b0c', roughness: 1 }));
    tunnel.position.set(0, 0.4, -0.49);
    g.add(tunnel);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.1, 0.95), padMat);
    seat.position.set(0, 0.12, -0.03);
    g.add(seat);
    const rearTub = new THREE.Mesh(loft([
      { z: 0.42, w: 0.84, h: 0.52, y: 0.38, r: 0.3 },
      { z: 1.0, w: 0.84, h: 0.5, y: 0.37, r: 0.3 },
    ], 6), this.bodyMat);
    g.add(rearTub);
    // padded cockpit rim (rounded rectangle tube around the opening)
    const rimPts: THREE.Vector3[] = [];
    const hw = 0.33, z0 = -0.5, z1 = 0.42, rr = 0.12, yR = 0.64;
    const corner = (cx: number, cz: number, a0: number) => { for (let k = 0; k <= 6; k++) { const a = a0 + (k / 6) * Math.PI / 2; rimPts.push(new THREE.Vector3(cx + Math.cos(a) * rr, yR, cz + Math.sin(a) * rr)); } };
    corner(hw - rr, z1 - rr, 0); corner(-hw + rr, z1 - rr, Math.PI / 2); corner(-hw + rr, z0 + rr, Math.PI); corner(hw - rr, z0 + rr, Math.PI * 1.5);
    const rim = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rimPts, true), 80, 0.035, 8, true), padMat);
    g.add(rim);
    // sidepods (visible low on the sides)
    for (const s of [-1, 1]) {
      const pod = new THREE.Mesh(loft([
        { z: -0.45, w: 0.06, h: 0.25, y: 0.42, r: 0.45 },
        { z: -0.25, w: 0.42, h: 0.4, y: 0.4, r: 0.4 },
        { z: 0.4, w: 0.46, h: 0.42, y: 0.38, r: 0.4 },
        { z: 1.3, w: 0.36, h: 0.3, y: 0.34, r: 0.45 },
        { z: 1.9, w: 0.16, h: 0.2, y: 0.3, r: 0.45 },
      ], 6), this.bodyMat);
      pod.position.x = s * 0.58;
      g.add(pod);
      // pod inlet (dark)
      const inlet = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.2), new THREE.MeshStandardMaterial({ color: '#050505' }));
      inlet.position.set(s * 0.6, 0.45, -0.255);
      inlet.rotation.y = Math.PI;
      inlet.rotation.y = 0;
      g.add(inlet);
      // floor edge
      const floor = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.02, 3.6), this.carbonMat);
      floor.position.set(s * 0.6, 0.07, 0.4);
      g.add(floor);
    }
    // airbox / roll hoop behind head (mirror visible)
    const airbox = new THREE.Mesh(loft([
      { z: 0.45, w: 0.24, h: 0.34, y: 0.86, r: 0.45 },
      { z: 0.7, w: 0.34, h: 0.42, y: 0.84, r: 0.4 },
      { z: 1.6, w: 0.34, h: 0.3, y: 0.7, r: 0.4 },
      { z: 2.8, w: 0.2, h: 0.14, y: 0.55, r: 0.45 },
    ], 6), this.bodyMat);
    g.add(airbox);
    // front wing (mostly hidden below the nose)
    const fw = new THREE.Group();
    for (let k = 0; k < 3; k++) {
      const el = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.012, 0.22 - k * 0.04), k === 0 ? this.carbonMat : this.bodyMat);
      el.position.set(0, 0.09 + k * 0.05, -3.55 + k * 0.12);
      el.rotation.x = -0.12 - k * 0.18;
      fw.add(el);
    }
    for (const s of [-1, 1]) {
      const ep = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.26, 0.5), this.secMat);
      ep.position.set(s * 0.98, 0.18, -3.5);
      fw.add(ep);
    }
    this.frontWingFlap = fw;
    g.add(fw);
    // camera pod / T-cam on airbox
    const tcam = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.12), this.accentMat);
    tcam.position.set(0, 1.04, 0.55);
    g.add(tcam);
  }

  private buildHalo() {
    const pts = [
      new THREE.Vector3(0, 0.62, -0.86),
      new THREE.Vector3(0, 0.79, -0.72),
      new THREE.Vector3(0, 0.9, -0.55),
    ];
    const pillar = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, 0.028, 10, false);
    const haloMat = this.carbonMat;
    this.group.add(new THREE.Mesh(pillar, haloMat));
    const hoop = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.36, 0.66, 0.36),
      new THREE.Vector3(-0.39, 0.84, 0.15),
      new THREE.Vector3(-0.34, 0.92, -0.2),
      new THREE.Vector3(-0.16, 0.925, -0.48),
      new THREE.Vector3(0, 0.925, -0.55),
      new THREE.Vector3(0.16, 0.925, -0.48),
      new THREE.Vector3(0.34, 0.92, -0.2),
      new THREE.Vector3(0.39, 0.84, 0.15),
      new THREE.Vector3(0.36, 0.66, 0.36),
    ]);
    const hoopGeo = new THREE.TubeGeometry(hoop, 64, 0.03, 10, false);
    this.group.add(new THREE.Mesh(hoopGeo, haloMat));
    // halo fairing underside darker
    // painted top strip
    const top = new THREE.Mesh(new THREE.TubeGeometry(hoop, 64, 0.02, 8, false), this.bodyMat);
    top.position.y = 0.014;
    this.group.add(top);
  }

  private buildWheels(compound: Compound) {
    const tyreMat = new THREE.MeshStandardMaterial({ color: '#141416', roughness: 0.92 });
    const rimMat = new THREE.MeshStandardMaterial({ color: '#2a2b2e', roughness: 0.3, metalness: 0.8 });
    const make = (rear: boolean) => {
      const r = 0.36, w = rear ? 0.4 : 0.32;
      const steer = new THREE.Group();
      const spin = new THREE.Group();
      const tyre = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 40, 1, true).rotateZ(Math.PI / 2), tyreMat);
      // rounded shoulders
      const sideTex = TX.tyreSidewallTexture(compound);
      const sideMat = new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.85 });
      this.tyreSideMats.push(sideMat);
      for (const s of [-1, 1]) {
        const side = new THREE.Mesh(new THREE.RingGeometry(0.235, r, 48, 1), sideMat);
        // map texture around ring: use polar uv
        const uv = side.geometry.attributes.uv as THREE.BufferAttribute;
        const p = side.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) {
          const x = p.getX(i), y = p.getY(i);
          uv.setXY(i, (Math.atan2(y, x) / (Math.PI * 2) + 0.5) * 4, (Math.hypot(x, y) - 0.235) / (r - 0.235));
        }
        side.rotation.y = s * Math.PI / 2;
        side.position.x = s * w / 2;
        spin.add(side);
        const rim = new THREE.Mesh(new THREE.CircleGeometry(0.235, 32), rimMat);
        rim.rotation.y = s * Math.PI / 2;
        rim.position.x = s * (w / 2 - 0.03);
        spin.add(rim);
        // wheel cover spoke marks
        const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, w + 0.02, 6).rotateZ(Math.PI / 2), this.accentMat);
        spin.add(nut);
      }
      spin.add(tyre);
      // brake disc glow (front)
      const discMat = new THREE.MeshStandardMaterial({ color: '#2b2b2b', emissive: '#ff4a00', emissiveIntensity: 0 });
      this.discs.push(discMat);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.03, 24).rotateZ(Math.PI / 2), discMat);
      steer.add(disc);
      steer.add(spin);
      return { steer, spin };
    };
    for (const s of [-1, 1]) {
      const { steer, spin } = make(false);
      steer.position.set(s * 0.93, 0.36, -1.95);
      this.group.add(steer);
      this.frontWheels.push(steer);
      this.frontSpin.push(spin);
      // suspension: upper/lower wishbones + pushrod
      const susMat = this.carbonMat;
      const arms: [number, number, number, number, number, number][] = [
        [0.18, 0.52, -1.75, 0.78, 0.5, -1.95], [0.18, 0.52, -2.2, 0.78, 0.5, -1.95],
        [0.16, 0.26, -1.7, 0.8, 0.2, -1.95], [0.16, 0.26, -2.25, 0.8, 0.2, -1.95],
        [0.2, 0.6, -1.85, 0.75, 0.24, -1.98],
      ];
      for (const [x1, y1, z1, x2, y2, z2] of arms) {
        const a = new THREE.Vector3(s * x1, y1, z1), b = new THREE.Vector3(s * x2, y2, z2);
        const len = a.distanceTo(b);
        const m = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, len, 6), susMat);
        m.position.copy(a).add(b).multiplyScalar(0.5);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
        this.group.add(m);
      }
      const rear = make(true);
      rear.steer.position.set(s * 0.9, 0.36, 1.6);
      this.group.add(rear.steer);
      this.rearSpin.push(rear.spin);
    }
  }

  private buildRear() {
    const g = this.group;
    // rear wing (visible in mirrors), with moving flap for active aero
    const ep = new THREE.MeshStandardMaterial({ color: this.team.secondary, roughness: 0.4 });
    for (const s of [-1, 1]) {
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.55, 0.55), ep);
      plate.position.set(s * 0.5, 0.75, 2.35);
      g.add(plate);
    }
    const main = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.015, 0.32), this.bodyMat);
    main.position.set(0, 0.68, 2.36);
    main.rotation.x = 0.15;
    g.add(main);
    const flap = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.012, 0.2), this.secMat);
    flap.position.set(0, 0.83, 2.48);
    g.add(flap);
    this.rearWingFlap = flap;
    // rain light
    const rl = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.02), new THREE.MeshStandardMaterial({ color: '#300', emissive: '#ff0000', emissiveIntensity: 0.4 }));
    rl.position.set(0, 0.32, 2.7);
    g.add(rl);
    // engine cover to rear
    const cover = new THREE.Mesh(loft([
      { z: 1.0, w: 0.7, h: 0.5, y: 0.4, r: 0.4 },
      { z: 2.3, w: 0.3, h: 0.26, y: 0.3, r: 0.45 },
      { z: 2.6, w: 0.16, h: 0.12, y: 0.28, r: 0.45 },
    ], 6), this.bodyMat);
    g.add(cover);
  }

  private buildMirrors() {
    const mirrorMatL = new THREE.MeshBasicMaterial({ map: this.mirrorRT.texture });
    const housingMat = this.bodyMat;
    for (const s of [-1, 1]) {
      const grp = new THREE.Group();
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.075, 0.07), housingMat);
      housing.position.z = -0.03;
      const geo = new THREE.PlaneGeometry(0.18, 0.06);
      // each mirror shows its half of the rear render, flipped horizontally
      const uv = geo.attributes.uv as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++) {
        const u = uv.getX(i);
        uv.setX(i, s < 0 ? (1 - u) * 0.5 : 0.5 + (1 - u) * 0.5);
      }
      const glass = new THREE.Mesh(geo, mirrorMatL);
      glass.position.z = 0.006;
      grp.add(housing, glass);
      // stalk
      const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.12, 0.02), this.carbonMat);
      stalk.position.set(-s * 0.05, -0.08, -0.03);
      grp.add(stalk);
      grp.position.set(s * 0.52, 0.74, -0.72);
      grp.rotation.y = -s * 0.16;
      grp.rotation.x = -0.05;
      this.group.add(grp);
    }
  }

  // ---------------- steering wheel ----------------
  private buildSteeringWheel() {
    const team = this.team;
    // pivot: on the steering column axis, tilted toward the driver
    this.wheelPivot.position.set(0, 0.605, -0.43);
    this.wheelPivot.rotation.x = -0.32;
    this.wheelPivot.add(this.wheel);
    this.group.add(this.wheelPivot);
    // column
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.3, 12).rotateX(Math.PI / 2), this.carbonMat);
    col.position.set(0, 0, -0.16);
    this.wheelPivot.add(col);
    this.buildWheelShape(team.wheelShape);
    this.wheel.add(this.wheelShapeGroup);

    // screen
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.112, 0.0595), new THREE.MeshBasicMaterial({ map: this.screenTex, toneMapped: false }));
    screen.position.set(0, 0.012, 0.0145);
    this.wheel.add(screen);
    const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.068, 0.006), new THREE.MeshStandardMaterial({ color: '#050505', roughness: 0.3 }));
    bezel.position.set(0, 0.012, 0.011);
    this.wheel.add(bezel);
    // shift lights: 15 LEDs across the top
    const ledGeo = new THREE.BoxGeometry(0.0055, 0.0045, 0.003);
    for (let i = 0; i < 15; i++) {
      const m = new THREE.Mesh(ledGeo, new THREE.MeshStandardMaterial({ color: '#111', emissive: '#000', emissiveIntensity: 3, toneMapped: false }));
      m.position.set(-0.0525 + i * 0.0075, 0.0505, 0.0168);
      this.leds.push(m);
      this.wheel.add(m);
    }
    // flag / warning LEDs on each side of the screen (3 each)
    for (const s of [-1, 1]) {
      for (let k = 0; k < 3; k++) {
        const m = new THREE.Mesh(new THREE.CircleGeometry(0.0028, 12), new THREE.MeshStandardMaterial({ color: '#111', emissive: '#000', emissiveIntensity: 3, toneMapped: false }));
        m.position.set(s * 0.068, 0.034 - k * 0.011, 0.0146);
        this.flagLeds.push(m);
        this.wheel.add(m);
      }
    }
    // buttons
    const btnDefs: { a: Action; label: string; x: number; y: number; color: string; r?: number }[] = [
      { a: 'radio', label: 'RADIO', x: -0.087, y: 0.033, color: '#1e6bff' },
      { a: 'aero', label: 'AERO', x: -0.087, y: 0.006, color: '#13c45a' },
      { a: 'limiter', label: 'PL', x: -0.087, y: -0.021, color: '#f2f2f2' },
      { a: 'neutral', label: 'N', x: -0.064, y: -0.04, color: '#ffd400', r: 0.0062 },
      { a: 'overtake', label: 'OT', x: 0.087, y: 0.033, color: '#a100ff' },
      { a: 'box', label: 'BOX', x: 0.087, y: 0.006, color: '#ff4b12' },
      { a: 'mark', label: 'MARK', x: 0.087, y: -0.021, color: '#8a8f96' },
      { a: 'page', label: 'PAGE', x: 0.064, y: -0.04, color: '#00b4ff', r: 0.0062 },
      { a: 'drink', label: 'DRINK', x: 0, y: -0.058, color: '#5cc8ff', r: 0.0055 },
    ];
    for (const d of btnDefs) {
      const r = d.r ?? 0.0075;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.05, 0.006, 20).rotateX(Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: d.color, roughness: 0.35, emissive: d.color, emissiveIntensity: 0.12 }));
      cap.position.set(d.x, d.y, 0.016);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r * 1.15, 0.0012, 6, 20), new THREE.MeshStandardMaterial({ color: '#888', metalness: 0.8, roughness: 0.3 }));
      ring.position.set(d.x, d.y, 0.0135);
      const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.026, 0.0065), new THREE.MeshBasicMaterial({ map: TX.labelTexture(d.label, '#e8e8e8', 128, 32, 20), transparent: true, toneMapped: false }));
      lab.position.set(d.x, d.y + r + 0.0045, 0.0142);
      cap.userData.action = d.a;
      this.wheel.add(cap, ring, lab);
      this.buttons.push({ mesh: cap, action: d.a, press: 0, baseZ: 0.016 });
      this.hitTargets.push(cap);
    }
    // rotaries (bottom row)
    const rotDefs: { key: Rotary['key']; label: string; x: number; y: number }[] = [
      { key: 'bb', label: 'BBAL', x: -0.04, y: -0.036 },
      { key: 'diff', label: 'DIFF', x: -0.016, y: -0.042 },
      { key: 'eng', label: 'STRAT', x: 0.016, y: -0.042 },
      { key: 'rech', label: 'RECH', x: 0.04, y: -0.036 },
    ];
    const knurl = new THREE.MeshStandardMaterial({ color: '#2d2f33', metalness: 0.85, roughness: 0.35 });
    for (const d of rotDefs) {
      const grp = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.009, 18).rotateX(Math.PI / 2), knurl);
      const pointer = new THREE.Mesh(new THREE.BoxGeometry(0.0018, 0.007, 0.001), new THREE.MeshBasicMaterial({ color: team.accent, toneMapped: false }));
      pointer.position.set(0, 0.0035, 0.0046);
      grp.add(body, pointer);
      grp.position.set(d.x, d.y, 0.017);
      const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.022, 0.0055), new THREE.MeshBasicMaterial({ map: TX.labelTexture(d.label, '#cfd3d8', 128, 32, 20), transparent: true, toneMapped: false }));
      lab.position.set(d.x, d.y - 0.0125, 0.0142);
      this.wheel.add(grp, lab);
      body.userData.rotary = d.key;
      this.hitTargets.push(body);
      this.rotaries.push({ mesh: grp, key: d.key, label: d.label, angle: 0, target: 0 });
    }
    // paddles (behind the wheel)
    const mkPaddle = (s: number, y: number, len: number, mat: THREE.Material) => {
      const pivot = new THREE.Group();
      const p = new THREE.Mesh(new THREE.BoxGeometry(len, 0.03, 0.004), mat);
      p.position.set(s * len / 2, 0, 0);
      pivot.add(p);
      pivot.position.set(s * 0.06, y, -0.014);
      pivot.rotation.z = -s * 0.15;
      this.wheel.add(pivot);
      return pivot;
    };
    this.paddleL = mkPaddle(-1, 0.035, 0.1, this.carbonMat);
    this.paddleR = mkPaddle(1, 0.035, 0.1, this.carbonMat);
    const clutchMat = new THREE.MeshStandardMaterial({ color: '#3b3e44', metalness: 0.7, roughness: 0.4 });
    mkPaddle(-1, -0.012, 0.085, clutchMat);
    mkPaddle(1, -0.012, 0.085, clutchMat);
    // paddle hit zones (for touch/mouse): invisible boxes over the grips' top
    for (const [s, act] of [[-1, 'downshift'], [1, 'upshift']] as [number, Action][]) {
      const hz = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.02), new THREE.MeshBasicMaterial({ visible: false }));
      hz.position.set(s * 0.15, 0.06, 0);
      hz.userData.action = act;
      this.wheel.add(hz);
      this.hitTargets.push(hz);
    }
  }

  private buildWheelShape(shape: Team['wheelShape']) {
    const grp = this.wheelShapeGroup;
    grp.clear();
    const ext = { depth: 0.014, bevelEnabled: true, bevelSize: 0.003, bevelThickness: 0.003, bevelSegments: 3, curveSegments: 10 };
    // central faceplate
    const face = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedRectShape(0.21, 0.13, 0.02, 0, -0.005), ext), this.carbonMat);
    face.position.z = -0.004;
    grp.add(face);
    // team-colour trim strip along the bottom
    const trim = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedRectShape(0.09, 0.003, 0.0012, 0, -0.0705), { ...ext, depth: 0.002, bevelSize: 0.001, bevelThickness: 0.001 }), this.accentMat);
    trim.position.z = 0.012;
    grp.add(trim);
    // grips
    for (const s of [-1, 1]) {
      const gs = new THREE.Shape();
      const tall = shape === 'butterfly' ? 0.1 : 0.075;
      const x0 = s * 0.102, x1 = s * 0.152;
      gs.moveTo(x0, -0.075);
      gs.quadraticCurveTo(s * 0.13, -0.095, x1 + s * 0.004, -0.07);
      gs.quadraticCurveTo(s * 0.168, 0, x1, tall);
      gs.quadraticCurveTo(s * 0.128, tall + 0.018, x0, tall - 0.005);
      gs.lineTo(x0, -0.075);
      if (s < 0) { /* keep winding consistent */ }
      const geo = new THREE.ExtrudeGeometry(gs, { depth: 0.026, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.007, bevelSegments: 4, curveSegments: 14 });
      geo.translate(0, 0, -0.01);
      const grip = new THREE.Mesh(geo, this.gripMat);
      if (shape === 'butterfly') grip.rotation.z = s * -0.06;
      grp.add(grip);
    }
    if (shape === 'closed') {
      const bar = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedRectShape(0.27, 0.016, 0.006, 0, 0.084), { ...ext, depth: 0.012 }), this.carbonMat);
      grp.add(bar);
    }
    // top centre: LED housing bump
    const led = new THREE.Mesh(new THREE.ExtrudeGeometry(roundedRectShape(0.125, 0.014, 0.005, 0, 0.0505), { ...ext, depth: 0.004 }), new THREE.MeshStandardMaterial({ color: '#0a0a0a', roughness: 0.4 }));
    led.position.z = 0.009;
    grp.add(led);
  }

  setTeam(team: Team) {
    this.team = team;
    this.bodyMat.color.set(team.primary);
    this.secMat.color.set(team.secondary);
    this.accentMat.color.set(team.accent);
    this.gripMat.color.set(team.grip);
    this.buildWheelShape(team.wheelShape);
    this.wheelShapeGroup.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  }

  setCompound(c: Compound) {
    for (const m of this.tyreSideMats) { m.map = TX.tyreSidewallTexture(c); m.needsUpdate = true; }
  }

  pressButton(a: Action) {
    for (const b of this.buttons) if (b.action === a) b.press = 1;
    if (a === 'upshift') this.paddleR.userData.press = 1;
    if (a === 'downshift') this.paddleL.userData.press = 1;
  }

  update(dt: number, s: { steer: number; wheelRot: number; steerAngle: number; brakeHeat: number; rpm: number; aeroX: boolean; rotary: Record<Rotary['key'], number> }) {
    // wheel rotation: ~±110° lock-to-lock visual
    const target = -s.steer * 1.9;
    this.wheel.rotation.z += (target - this.wheel.rotation.z) * Math.min(1, dt * 30);
    for (const w of this.frontWheels) w.rotation.y = -s.steerAngle;
    for (const w of this.frontSpin) w.rotation.x = -s.wheelRot;
    for (const w of this.rearSpin) w.rotation.x = -s.wheelRot;
    for (const d of this.discs) d.emissiveIntensity = Math.max(0, s.brakeHeat) * 2.5;
    // buttons
    for (const b of this.buttons) {
      b.press = Math.max(0, b.press - dt * 6);
      b.mesh.position.z = b.baseZ - b.press * 0.003;
    }
    for (const p of [this.paddleL, this.paddleR]) {
      const pr = (p.userData.press as number) ?? 0;
      p.userData.press = Math.max(0, pr - dt * 7);
      p.rotation.x = -pr * 0.25;
    }
    for (const r of this.rotaries) {
      r.target = s.rotary[r.key];
      r.angle += (r.target - r.angle) * Math.min(1, dt * 18);
      r.mesh.rotation.z = -r.angle;
    }
    // active aero flaps
    const flapT = s.aeroX ? -0.55 : 0.35;
    this.rearWingFlap.rotation.x += (flapT - this.rearWingFlap.rotation.x) * Math.min(1, dt * 10);
  }

  renderMirrors(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    const rt = this.mirrorRT;
    rt.scissorTest = true;
    this.rearCams.forEach((cam, i) => {
      rt.viewport.set(i * 384, 0, 384, 128);
      rt.scissor.set(i * 384, 0, 384, 128);
      renderer.setRenderTarget(rt);
      renderer.render(scene, cam);
    });
    rt.scissorTest = false;
    rt.viewport.set(0, 0, 768, 128);
    rt.scissor.set(0, 0, 768, 128);
    renderer.setRenderTarget(null);
  }

  setLeds(colors: (string | null)[], flags: (string | null)[]) {
    this.leds.forEach((m, i) => {
      const mat = m.material as THREE.MeshStandardMaterial;
      const c = colors[i];
      if (c) { mat.emissive.set(c); mat.color.set(c); } else { mat.emissive.set('#000'); mat.color.set('#111'); }
    });
    this.flagLeds.forEach((m, i) => {
      const mat = m.material as THREE.MeshStandardMaterial;
      const c = flags[i];
      if (c) { mat.emissive.set(c); mat.color.set(c); } else { mat.emissive.set('#000'); mat.color.set('#111'); }
    });
  }
}
