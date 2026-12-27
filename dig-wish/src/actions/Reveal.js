import * as THREE from '../../lib/three.module.min.js';
import { ITEM_BY_ID } from '../data/items.js';
import { RARITY } from '../data/rarity.js';

/**
 * Синематик показа находки: предмет крутится на тёмном фоне, лучи, вспышка.
 *
 * КАДРИРОВАНИЕ. Раньше предмет просто приводили к «наибольшая сторона = 1.25»
 * и снимали фиксированной камерой. Отсюда две беды:
 *   • пузатые находки вылезали за края — при вращении вокруг вертикали важна не
 *     ширина коробки, а РАДИУС вращения: у кубической модели он в 1.4 раза
 *     больше стороны;
 *   • камера целилась на 0.63 ниже предмета, чтобы освободить низ под подписи,
 *     но столько кадр не отдаёт: верхушка находки уезжала за верхнюю кромку.
 * Теперь масштаб считается от реального кадра: сколько осталось по высоте после
 * полосы с текстом и сколько влезает по ширине с учётом вращения. Считаем по
 * ближней точке наезда камеры — дальше предмет только меньше.
 */

const HOLDER_Y = 0.45;
const DIST_FAR = 2.9;         // откуда камера стартует
const DIST_NEAR = 2.45;       // и куда доезжает — по ней и меряем запас
const FILL_H = 0.86;          // какую долю ширины кадра занимает предмет
const FILL_V = 0.90;          // и свободной по высоте полосы
const BAND_MIN = 0.20;
const BAND_MAX = 0.60;
const POP_PEAK = 1.03;        // насколько easeOutBack перелетает 1 на пике

export class Reveal {
  constructor(renderer, models) {
    this.models = models;
    this.scene = renderer.subScene;
    this.camera = renderer.subCamera;
    this.active = false;
    this.t = 0;
    this.dur = 3.0;
    this.textBand = 0.32;     // доля высоты экрана под названием и ценой
    this._lookY = 0;
    this._aspect = 0;

    this.root = new THREE.Group();
    this.root.visible = false;
    this.scene.add(this.root);

    // лучи
    const rays = new THREE.Group();
    this.rayMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.16,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    const g = new THREE.PlaneGeometry(0.11, 4.5);
    g.translate(0, 2.25, 0);
    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(g, this.rayMat);
      m.rotation.z = (i / 14) * Math.PI * 2;
      rays.add(m);
    }
    rays.position.z = -0.6;
    this.rays = rays;
    this.root.add(rays);

    // вспышка-диск
    this.flash = new THREE.Mesh(
      new THREE.CircleGeometry(1.4, 24),
      new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    );
    this.flash.position.z = -0.35;
    this.root.add(this.flash);

    this.holder = new THREE.Group();
    this.root.add(this.holder);
  }

  /**
   * Сколько экрана снизу занято подписями. Меряется по живой вёрстке: на
   * телефоне боком строки съедают вдвое большую долю кадра, чем на десктопе,
   * и зашитая константа обязательно оказалась бы неверной.
   */
  setTextBand(frac) {
    if (!(frac > 0)) return;
    const v = Math.max(BAND_MIN, Math.min(BAND_MAX, frac));
    if (Math.abs(v - this.textBand) < 0.005) return;
    this.textBand = v;
    if (this.item) this._fit();
  }

  begin(entry) {
    const info = ITEM_BY_ID[entry.id];
    this.active = true;
    this.t = 0;
    this.root.visible = true;

    if (this.item) { this.holder.remove(this.item); this.item = null; }
    const scale = info ? info.scale : 1;
    this.item = this.models.make(entry.id, scale);
    const bb = this.models.boundsOf(entry.id);
    const size = new THREE.Vector3(); bb.getSize(size);
    const center = new THREE.Vector3(); bb.getCenter(center);
    this._scale = scale;
    this._center = center;
    this._hy = Math.max(1e-4, (size.y * scale) / 2);
    // при вращении вокруг вертикали предмет заметает круг — по горизонтали
    // считаем именно радиус, иначе широкая находка вылезет боком
    this._rxz = Math.max(1e-4, Math.hypot(size.x * scale, size.z * scale) / 2);
    this.holder.add(this.item);
    this._fit();

    const rar = info ? RARITY[info.rarity] : RARITY.common;
    this.rayMat.color.setHex(rar.color);
    this.rayMat.opacity = 0.16 + rar.order * 0.05;
    this.rays.visible = true;

    this.camera.position.set(0, HOLDER_Y, DIST_FAR);
    this.camera.lookAt(0, this._lookY, 0);
    this.holder.position.set(0, HOLDER_Y, 0);
    this.rays.position.set(0, HOLDER_Y, -0.6);
    this.flash.position.set(0, HOLDER_Y, -0.35);
    for (const c of this.camera.children) c.visible = false;
  }

  /**
   * Подогнать масштаб находки и наклон камеры под текущий кадр.
   *
   * Считать по плоскости центра предмета нельзя: ближний угол модели заметно
   * ближе к камере, а там кадр уже, и именно он вылезал за край. По ширине
   * берём точную границу для тела вращения (asin(R/d) ≤ угол полукадра), по
   * высоте — с запасом, от самой близкой точки силуэта.
   */
  _fit() {
    const cam = this.camera;
    const tanV = Math.tan((cam.fov * Math.PI) / 360);
    const tanH = tanV * (cam.aspect || 1);
    // предельный радиус вращения: дальше силуэт выходит за боковую кромку
    const kh = (DIST_NEAR * Math.sin(Math.atan(tanH * FILL_H))) / this._rxz;
    // по высоте: половина свободной полосы, померенная на глубине ближней точки
    const a = tanV * (1 - this.textBand) * FILL_V;
    const kv = (DIST_NEAR * a) / (this._hy + this._rxz * a);
    // на пике «отскока» появления находка мгновение больше — учитываем сразу,
    // иначе именно в этот кадр она и цепляет кромку
    const k = Math.min(kv, kh) / POP_PEAK;
    const halfV = DIST_NEAR * tanV;
    const s = this._scale * k;
    this.item.scale.setScalar(s);
    this.item.position.copy(this._center).multiplyScalar(-s);
    // целимся ниже находки ровно на полполосы текста — она поднимается в кадре,
    // а снизу освобождается место под название и цену
    this._lookY = HOLDER_Y - halfV * this.textBand;
    this._aspect = cam.aspect;
  }

  update(dt) {
    if (!this.active) return;
    this.t += dt;
    if (this.item && this.camera.aspect !== this._aspect) this._fit();
    const k = Math.min(1, this.t / 0.55);
    this.holder.rotation.y += dt * 0.9;
    this.holder.scale.setScalar(easeOutBack(k));
    this.rays.rotation.z += dt * 0.35;
    this.flash.material.opacity = Math.max(0, 1 - this.t * 3.2);
    this.flash.scale.setScalar(1 + this.t * 3);
    const d = DIST_FAR - Math.min(DIST_FAR - DIST_NEAR, this.t * 0.16);
    this.camera.position.set(0, HOLDER_Y, d);
    this.camera.lookAt(0, this._lookY, 0);
  }

  get finished() { return this.t >= this.dur; }

  end() {
    this.active = false;
    this.root.visible = false;
    if (this.item) { this.holder.remove(this.item); this.item = null; }
    this.holder.scale.setScalar(1);
    this.holder.rotation.set(0, 0, 0);
    for (const c of this.camera.children) c.visible = true;
  }
}

/** Мягкий «отскок»: с прежними 1.7 находка на пике вырастала на 10% и в этот
 *  момент цепляла край кадра. 3% хватает, чтобы появление читалось живым. */
function easeOutBack(x) {
  const c1 = 0.9, c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}
