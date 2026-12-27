import * as THREE from '../../lib/three.module.min.js';
import { ITEM_BY_ID } from '../data/items.js';
import { disposeObject } from './Build.js';
import { buildShovel, buildDetector, buildWasher, buildBag } from '../world/Tools.js';
import { DETECTORS, SHOVELS, SPRAYS, BAGS } from '../data/gear.js';

/**
 * Сторона иконки в пикселях.
 *
 * Иконка карточки на экране — до 90 CSS-пикселей, то есть на телефоне с
 * devicePixelRatio 3 это 270 физических точек. Из 192 их растягивали в полтора
 * раза, и витрина выглядела мягче остального интерфейса. На плотных экранах
 * берём 288 — ровно под самый крупный случай; дальше расти незачем, кодирование
 * PNG на каждую находку не бесплатное.
 */
const S = (typeof window !== 'undefined' && (window.devicePixelRatio || 1) >= 2) ? 288 : 192;
const GEAR = { detector: DETECTORS, shovel: SHOVELS, spray: SPRAYS, bag: BAGS };
const GEAR_BUILD = { detector: buildDetector, shovel: buildShovel, spray: buildWasher, bag: buildBag };
// Длинные инструменты кладём по диагонали: вертикально они занимают узкую
// полоску в квадрате иконки и выглядят вдвое мельче, чем есть.
const GEAR_VIEW = {
  detector: { rot: [0.05, -0.6, 0.62], fit: 1.98, cam: [1.0, 0.35, 2.85] },
  shovel: { rot: [0.05, -0.7, 0.72], fit: 1.98, cam: [0.9, 0.30, 2.85] },
  spray: { rot: [0.14, 2.35, 0.16], fit: 1.72, cam: [1.1, 0.7, 2.8] },
  bag: { rot: [0.05, 0.55, 0], fit: 1.66, cam: [1.2, 0.8, 2.8] },
};

/** Иконки находок: рендер в offscreen-таргет, кэш в data URL */
export class Thumbs {
  constructor(renderer, models) {
    this.r = renderer;
    this.models = models;
    this.cache = new Map();
    this.rt = new THREE.WebGLRenderTarget(S, S, {
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat, colorSpace: THREE.SRGBColorSpace,
    });
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(35, 1, 0.1, 20);
    this.cam.position.set(1.9, 1.5, 2.4);
    this.cam.lookAt(0, 0, 0);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x4a5560, 1.15));
    const d = new THREE.DirectionalLight(0xffffff, 1.15);
    d.position.set(2, 3, 2.5);
    this.scene.add(d);
    this.holder = new THREE.Group();
    this.scene.add(this.holder);
    this.buf = new Uint8Array(S * S * 4);
  }

  get(id) {
    if (this.cache.has(id)) return this.cache.get(id);
    let url = '';
    try { url = this._render(id); } catch (e) { url = ''; }
    this.cache.set(id, url);
    return url;
  }

  /** Иконка снаряжения: тот же 3D-объект, что игрок носит в руках */
  gear(kind, index) {
    const key = 'g:' + kind + ':' + index;
    if (this.cache.has(key)) return this.cache.get(key);
    let url = '';
    try { url = this._renderGear(kind, index); } catch (e) { url = ''; }
    this.cache.set(key, url);
    return url;
  }

  _renderGear(kind, index) {
    const cfg = GEAR[kind] && GEAR[kind][index];
    const build = GEAR_BUILD[kind];
    if (!cfg || !build) return '';
    const view = GEAR_VIEW[kind] || GEAR_VIEW.bag;
    const obj = build(cfg);
    // ZYX: наклон по Z применяется ПОСЛЕДНИМ. При обычном XYZ поворот вокруг
    // вертикали «съедал» диагональ, и лопата снова вставала столбиком.
    obj.rotation.set(view.rot[0], view.rot[1], view.rot[2], 'ZYX');
    obj.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(obj);
    const size = new THREE.Vector3(); bb.getSize(size);
    const center = new THREE.Vector3(); bb.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z) || 1;
    const norm = view.fit / maxDim;
    const wrap = new THREE.Group();
    obj.position.copy(center).multiplyScalar(-1);
    wrap.add(obj);
    wrap.scale.setScalar(norm);
    this.holder.add(wrap);
    this.cam.position.set(view.cam[0], view.cam[1], view.cam[2]);
    this.cam.lookAt(0, 0, 0);

    const url = this._grab();

    this.holder.remove(wrap);
    disposeObject(obj);
    this.cam.position.set(1.9, 1.5, 2.4);
    this.cam.lookAt(0, 0, 0);
    return url;
  }

  _render(id) {
    const info = ITEM_BY_ID[id];
    const scale = info ? info.scale : 1;
    const mesh = this.models.make(id, scale);
    const bb = this.models.boundsOf(id);
    const size = new THREE.Vector3(); bb.getSize(size);
    const center = new THREE.Vector3(); bb.getCenter(center);
    const maxDim = Math.max(size.x, size.y, size.z) * scale || 1;
    const norm = 1.6 / maxDim;
    mesh.scale.setScalar(scale * norm);
    mesh.position.copy(center).multiplyScalar(-scale * norm);
    mesh.castShadow = false;
    this.holder.add(mesh);
    const url = this._grab();
    this.holder.remove(mesh);
    return url;
  }

  _grab() {
    const gl = this.r.gl;
    const prevTarget = gl.getRenderTarget();
    gl.setRenderTarget(this.rt);
    gl.setClearColor(0x000000, 0);
    gl.clear(true, true, false);
    gl.render(this.scene, this.cam);
    gl.readRenderTargetPixels(this.rt, 0, 0, S, S, this.buf);
    gl.setRenderTarget(prevTarget);
    gl.setClearColor(this.r._clear ?? 0x8fd8f0, 1);

    const c = document.createElement('canvas');
    c.width = c.height = S;
    const ctx = c.getContext('2d');
    const img = ctx.createImageData(S, S);
    // перевернуть по вертикали
    for (let y = 0; y < S; y++) {
      const src = (S - 1 - y) * S * 4;
      img.data.set(this.buf.subarray(src, src + S * 4), y * S * 4);
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }

  dispose() {
    this.rt.dispose();
    this.cache.clear();
  }
}
