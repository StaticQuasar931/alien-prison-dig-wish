import * as THREE from '../../lib/three.module.min.js';
import { whiteColors } from './Build.js';

const MAX = 420;

/** Пул кубических частиц (песок, брызги, искры) на одном InstancedMesh */
export class Particles {
  constructor(scene) {
    const geo = whiteColors(new THREE.BoxGeometry(1, 1, 1));
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), MAX);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.count = 0;
    scene.add(this.mesh);
    this.scene = scene;

    this.p = new Array(MAX);
    for (let i = 0; i < MAX; i++) {
      this.p[i] = { life: 0, max: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 1, s0: 1, g: -18, fl: 0.03, rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0, r: 1, gc: 1, b: 1 };
    }
    this.alive = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._v = new THREE.Vector3();
    this._sv = new THREE.Vector3();
    this._c = new THREE.Color();
  }

  spawn(opts) {
    if (this.alive >= MAX) return;
    const p = this.p[this.alive++];
    p.life = 0;
    p.max = opts.life ?? 0.8;
    p.x = opts.x; p.y = opts.y; p.z = opts.z;
    p.vx = opts.vx ?? 0; p.vy = opts.vy ?? 0; p.vz = opts.vz ?? 0;
    p.s0 = p.s = opts.size ?? 0.16;
    p.g = opts.gravity ?? -18;
    p.fl = opts.floor ?? 0.03;
    p.rx = Math.random() * 6.28; p.ry = Math.random() * 6.28; p.rz = Math.random() * 6.28;
    p.wx = (Math.random() - 0.5) * 8; p.wy = (Math.random() - 0.5) * 8; p.wz = (Math.random() - 0.5) * 8;
    this._c.setHex(opts.color ?? 0xe9e58c, THREE.SRGBColorSpace);
    p.r = this._c.r; p.gc = this._c.g; p.b = this._c.b;
  }

  burst(n, opts) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (opts.speed ?? 4) * (0.4 + Math.random() * 0.8);
      this.spawn({
        ...opts,
        x: opts.x + (Math.random() - 0.5) * (opts.spread ?? 0.4),
        y: opts.y + Math.random() * 0.2,
        z: opts.z + (Math.random() - 0.5) * (opts.spread ?? 0.4),
        vx: Math.cos(a) * sp * 0.55,
        vy: (opts.up ?? 4) * (0.5 + Math.random()),
        vz: Math.sin(a) * sp * 0.55,
        size: (opts.size ?? 0.16) * (0.6 + Math.random() * 0.8),
        life: (opts.life ?? 0.8) * (0.7 + Math.random() * 0.6),
      });
    }
  }

  update(dt) {
    let i = 0;
    while (i < this.alive) {
      const p = this.p[i];
      p.life += dt;
      if (p.life >= p.max) {
        const last = this.p[this.alive - 1];
        this.p[this.alive - 1] = p;
        this.p[i] = last;
        this.alive--;
        continue;
      }
      p.vy += p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < p.fl) { p.y = p.fl; p.vy *= -0.32; p.vx *= 0.7; p.vz *= 0.7; }
      p.rx += p.wx * dt; p.ry += p.wy * dt; p.rz += p.wz * dt;
      const k = 1 - p.life / p.max;
      p.s = p.s0 * (0.35 + 0.65 * k);
      i++;
    }

    const im = this.mesh;
    for (let j = 0; j < this.alive; j++) {
      const p = this.p[j];
      this._e.set(p.rx, p.ry, p.rz);
      this._q.setFromEuler(this._e);
      this._v.set(p.x, p.y, p.z);
      this._sv.set(p.s, p.s, p.s);
      this._m.compose(this._v, this._q, this._sv);
      im.setMatrixAt(j, this._m);
      im.instanceColor.setXYZ(j, p.r, p.gc, p.b);
    }
    im.count = this.alive;
    im.instanceMatrix.needsUpdate = true;
    im.instanceColor.needsUpdate = true;
  }

  clear() { this.alive = 0; this.mesh.count = 0; }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
