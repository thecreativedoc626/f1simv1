// Lightweight CPU particle system: tyre smoke, sparks, gravel dust.
import * as THREE from 'three';

const MAX = 900;

export class Particles {
  points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 4);
  private size = new Float32Array(MAX);
  private life = new Float32Array(MAX);
  private maxLife = new Float32Array(MAX);
  private kind = new Uint8Array(MAX); // 0 smoke, 1 spark, 2 dust
  private next = 0;

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `attribute float size; attribute vec4 color; varying vec4 vC;
        void main(){ vC = color; vec4 mv = modelViewMatrix*vec4(position,1.0); gl_PointSize = size*(420.0/-mv.z); gl_Position = projectionMatrix*mv; }`,
      fragmentShader: `varying vec4 vC; void main(){ vec2 d = gl_PointCoord-0.5; float r = length(d); if(r>0.5) discard; float a = smoothstep(0.5,0.0,r); gl_FragColor = vec4(vC.rgb, vC.a*a); }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
  }

  spawn(kind: 0 | 1 | 2, p: THREE.Vector3, v: THREE.Vector3, life: number, size: number) {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    this.life[i] = life; this.maxLife[i] = life;
    this.size[i] = size; this.kind[i] = kind;
  }

  update(dt: number) {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) { this.col[i * 4 + 3] = 0; continue; }
      this.life[i] -= dt;
      const k = this.kind[i];
      const f = Math.max(0, this.life[i] / this.maxLife[i]);
      const drag = k === 1 ? 0.6 : 2.2;
      for (let a = 0; a < 3; a++) {
        this.vel[i * 3 + a] *= Math.max(0, 1 - drag * dt);
        this.pos[i * 3 + a] += this.vel[i * 3 + a] * dt;
      }
      if (k === 1) this.vel[i * 3 + 1] -= 9.8 * dt;
      else this.vel[i * 3 + 1] += 0.6 * dt;
      if (this.pos[i * 3 + 1] < 0.01) { this.pos[i * 3 + 1] = 0.01; this.vel[i * 3 + 1] *= -0.3; }
      if (k === 0) { this.size[i] += dt * 2.2; this.col.set([0.85, 0.85, 0.87, 0.35 * f], i * 4); }
      else if (k === 1) this.col.set([1.0, 0.75 + 0.25 * f, 0.3 * f, f], i * 4);
      else { this.size[i] += dt * 1.2; this.col.set([0.62, 0.55, 0.42, 0.45 * f], i * 4); }
    }
    const g = this.points.geometry;
    (g.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.color as THREE.BufferAttribute).needsUpdate = true;
    (g.attributes.size as THREE.BufferAttribute).needsUpdate = true;
  }
}
