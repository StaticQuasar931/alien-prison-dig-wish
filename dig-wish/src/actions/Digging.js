import * as THREE from '../../lib/three.module.min.js';

const BASE_WORK = 30;   // «единиц» на находку при силе 1

export class Digging {
  constructor(scene, particles) {
    this.scene = scene;
    this.particles = particles;
    this.active = false;
    this.progress = 0;
    this.need = BASE_WORK;
    this.x = 0; this.z = 0;
    this.sandColor = 0xe9e58c;

    const geo = new THREE.CircleGeometry(1, 20);
    geo.rotateX(-Math.PI / 2);
    this.hole = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color: 0x6b5f2e, transparent: true, opacity: 0, depthWrite: false,
    }));
    this.hole.renderOrder = 3;
    scene.add(this.hole);
  }

  start(x, z, zoneDigMul, sandColor) {
    this.active = true;
    this.progress = 0;
    this.need = BASE_WORK * zoneDigMul;
    this.x = x; this.z = z;
    this.sandColor = sandColor;
    this.hole.position.set(x, 0.05, z);
    this.hole.scale.setScalar(0.6);
    this.hole.material.opacity = 0.0;
  }

  /** Возвращает true, если находка выкопана */
  hit(power) {
    if (!this.active) return false;
    this.progress += power * (0.9 + Math.random() * 0.25);
    const k = Math.min(1, this.progress / this.need);
    this.hole.scale.setScalar(0.6 + k * 1.5);
    this.hole.material.opacity = 0.1 + k * 0.42;
    this.particles.burst(9, {
      x: this.x, y: 0.25, z: this.z,
      color: this.sandColor, size: 0.2, speed: 5.4, up: 5.4, life: 0.75, spread: 0.7,
    });
    if (this.progress >= this.need) {
      this.particles.burst(26, {
        x: this.x, y: 0.3, z: this.z,
        color: this.sandColor, size: 0.24, speed: 7, up: 8, life: 1.05, spread: 0.9,
      });
      this.active = false;
      return true;
    }
    return false;
  }

  /**
   * Медленный откат, чтобы приходилось «спамить».
   *
   * Доля намеренно маленькая: сложность копания на дальних островах выросла в
   * 12 раз, и при прежних 5.5% отката в секунду слабая лопата не просто копала
   * бы медленно — она не сдвинула бы полосу вообще. Отстающее снаряжение должно
   * читаться как «долго», а не как «невозможно».
   */
  update(dt) {
    if (this.active && this.progress > 0) {
      this.progress = Math.max(0, this.progress - this.need * 0.02 * dt);
    }
    if (!this.active && this.hole.material.opacity > 0) {
      this.hole.material.opacity = Math.max(0, this.hole.material.opacity - dt * 0.35);
    }
  }

  get ratio() { return Math.min(1, this.progress / this.need); }

  dispose() {
    this.scene.remove(this.hole);
    this.hole.geometry.dispose();
    this.hole.material.dispose();
  }
}
