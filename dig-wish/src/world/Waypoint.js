import * as THREE from '../../lib/three.module.min.js';
import { Builder, mergeParts } from '../render/Build.js';

const COUNT = 14;
const GAP = 3.2;

/**
 * Дорожка из «шевронов» на песке, ведущая к цели.
 *
 * Ориентация: инстансы разворачиваются на atan2(dx, dz), а при таком повороте
 * «вперёд» — это локальная ось +Z. Поэтому остриё галочки собрано в +Z; со
 * старыми знаками углов половинки сходились в -Z, и вся дорожка показывала
 * ровно в противоположную от цели сторону.
 */
export class Waypoint {
  constructor(scene) {
    const b = new Builder();
    const BASE = 0xf0a81c, LIT = 0xfff0b4;
    // две «палки» под углом, сходящиеся остриём в +Z
    b.box(BASE, -0.34, 0, 0, 0.95, 0.07, 0.30, 0, -0.62, 0);
    b.box(BASE, 0.34, 0, 0, 0.95, 0.07, 0.30, 0, 0.62, 0);
    // светлая жилка сверху — шеврон читается и на выгоревшем песке
    b.box(LIT, -0.33, 0.05, 0.01, 0.80, 0.03, 0.13, 0, -0.62, 0);
    b.box(LIT, 0.33, 0.05, 0.01, 0.80, 0.03, 0.13, 0, 0.62, 0);
    const geo = mergeParts([...b.groups.values()][0]);

    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false,
    }), COUNT);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 3), 3);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
    this.scene = scene;

    this.t = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3(1.4, 1, 1.4);
    this.target = null;

    // маркер над целью
    this.pin = new THREE.Group();
    const pb = new Builder();
    pb.box(0xffd84a, 0, 0.5, 0, 1.0, 1.0, 1.0);
    pb.box(0xffd84a, 0, 1.25, 0, 1.5, 0.6, 1.5, 0, 0, 0);
    pb.cone(0xf0a81c, 0, -0.5, 0, 0.45, 0.7, 4, Math.PI, Math.PI / 4, 0);
    const pgeo = mergeParts([...pb.groups.values()][0]);
    const pm = new THREE.Mesh(pgeo, new THREE.MeshBasicMaterial({ vertexColors: true }));
    this.pin.add(pm);
    this.pin.visible = false;
    scene.add(this.pin);

    // круг на песке под целью: издалека видно, куда именно идти
    const rgeo = new THREE.RingGeometry(0.62, 0.92, 26);
    rgeo.rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(rgeo, new THREE.MeshBasicMaterial({
      color: 0xffd84a, transparent: true, opacity: 0.5, depthWrite: false,
    }));
    this.ring.renderOrder = 3;
    this.ring.visible = false;
    scene.add(this.ring);
  }

  /**
   * @param marked цель уже отмечена чем-то своим (маяком объявленного клада) —
   *   тогда собственные значок и круг не рисуем: два указателя в одной точке
   *   спорят друг с другом. Сами шевроны остаются золотыми: цвет тут значит
   *   «сюда идти», а класс клада показывают маяк, пятно и стрелка.
   */
  setTarget(x, z, marked) {
    if (x === null || x === undefined) { this.target = null; return; }
    if (!this.target) this.target = { x, z };
    else { this.target.x = x; this.target.z = z; }
    this.marked = !!marked;
  }

  update(dt, from) {
    this.t += dt;
    if (!this.target) {
      this.mesh.count = 0;
      this.pin.visible = false;
      this.ring.visible = false;
      return;
    }
    const dx = this.target.x - from.x;
    const dz = this.target.z - from.z;
    const dist = Math.hypot(dx, dz);

    const own = !this.marked;                     // цель ничем больше не отмечена
    this.pin.visible = own && dist > 4;
    this.pin.position.set(this.target.x, 3.2 + Math.sin(this.t * 2.4) * 0.28, this.target.z);
    this.pin.rotation.y = this.t * 0.9;

    // круг пульсирует — «пришли сюда»
    const puls = 0.5 + 0.5 * Math.sin(this.t * 3.1);
    this.ring.visible = own;
    this.ring.position.set(this.target.x, 0.07, this.target.z);
    this.ring.scale.setScalar(1 + puls * 0.22);
    this.ring.material.opacity = 0.28 + puls * 0.34;

    if (dist < 4) { this.mesh.count = 0; return; }

    const ang = Math.atan2(dx, dz);
    const n = Math.min(COUNT, Math.max(3, Math.floor(dist / GAP)));
    const step = Math.min(GAP, dist / n);
    const flow = (this.t * 2.6) % 1;
    this._e.set(0, ang, 0);
    this._q.setFromEuler(this._e);
    const ux = dx / dist, uz = dz / dist;
    for (let i = 0; i < n; i++) {
      const k = (i + flow) / n;               // 0 — под ногами, 1 — у цели
      const d = 2.4 + (i + flow) * step;
      // бегущая «волна» яркости от игрока к цели: подсказка сама показывает
      // направление движения, даже если стоять на месте
      const wave = Math.pow(Math.max(0, Math.sin((k - flow * 0.6) * Math.PI * 2.2)), 3);
      const fade = 1 - k * 0.45;
      const lift = Math.sin(this.t * 4 - i * 0.7) * 0.02;
      this._p.set(from.x + ux * d, 0.09 + lift, from.z + uz * d);
      const sc = (1.35 - k * 0.28) * (1 + wave * 0.10);
      this._s.set(sc, 1, sc);
      this._m.compose(this._p, this._q, this._s);
      this.mesh.setMatrixAt(i, this._m);
      const b = fade * (0.72 + wave * 0.55);
      this.mesh.instanceColor.setXYZ(i, b, b * 0.98, b * 0.9);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.scene.remove(this.pin);
    this.scene.remove(this.ring);
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.ring.geometry.dispose();
    this.ring.material.dispose();
  }
}
