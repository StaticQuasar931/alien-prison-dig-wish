import * as THREE from '../../lib/three.module.min.js';
import { vcMaterial } from './Build.js';

/**
 * Формат DGM1 (генерируется tools/build_treasures.py в Blender):
 *   'D','G','M','1' | u16 version | u16 meshCount
 *   на каждый меш: u8 nameLen | name(utf8) | u16 vCount | u16 iCount
 *                  f32 pos[3v] | i8 nrm[3v] | u8 col[3v] | u16 idx[i]
 * Все блоки выровнены по 4 байта.
 */
export class ModelLoader {
  constructor() {
    this.geoms = new Map();   // id -> BufferGeometry
    this.material = vcMaterial();
    this.materialFlat = vcMaterial({ flatShading: true });
  }

  async loadPack(url, timeoutMs = 20000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let buf;
    try {
      const r = await fetch(url, { signal: controller.signal });
      if (!r.ok) return false;
      buf = await r.arrayBuffer();
    } catch (e) { return false; }
    finally { clearTimeout(timer); }
    try { this.parse(buf); return true; } catch (e) { return false; }
  }

  parse(buf) {
    const dv = new DataView(buf);
    let o = 0;
    if (dv.getUint8(0) !== 68 || dv.getUint8(1) !== 71 || dv.getUint8(2) !== 77 || dv.getUint8(3) !== 49) {
      throw new Error('bad magic');
    }
    o = 4;
    dv.getUint16(o, true); o += 2;             // version
    const count = dv.getUint16(o, true); o += 2;

    for (let i = 0; i < count; i++) {
      const nl = dv.getUint8(o); o += 1;
      let name = '';
      for (let k = 0; k < nl; k++) name += String.fromCharCode(dv.getUint8(o + k));
      o += nl;
      o = align4(o);
      const vc = dv.getUint32(o, true); o += 4;
      const ic = dv.getUint32(o, true); o += 4;

      const pos = new Float32Array(buf.slice(o, o + vc * 12)); o += vc * 12;
      const nrmI = new Int8Array(buf.slice(o, o + vc * 3)); o += vc * 3;
      o = align4(o);
      const colU = new Uint8Array(buf.slice(o, o + vc * 3)); o += vc * 3;
      o = align4(o);
      const idx = new Uint16Array(buf.slice(o, o + ic * 2)); o += ic * 2;
      o = align4(o);

      const nrm = new Float32Array(vc * 3);
      for (let k = 0; k < vc * 3; k++) nrm[k] = Math.max(-1, nrmI[k] / 127);
      const col = new Float32Array(vc * 3);
      for (let k = 0; k < vc * 3; k++) col[k] = srgbToLinear(colU[k] / 255);

      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setIndex(new THREE.BufferAttribute(idx, 1));
      g.computeBoundingSphere();
      g.computeBoundingBox();
      this.geoms.set(name, g);
    }
  }

  has(id) { return this.geoms.has(id); }

  /** Меш находки. Если модели нет — процедурная заглушка. */
  make(id, scale = 1) {
    let g = this.geoms.get(id);
    let flat = false;
    if (!g) { g = fallbackGeometry(id); flat = true; this.geoms.set(id, g); }
    const m = new THREE.Mesh(g, flat ? this.materialFlat : this.material);
    m.castShadow = true;
    m.scale.setScalar(scale);
    return m;
  }

  /** Габарит модели (для позиционирования на подиуме) */
  boundsOf(id) {
    let g = this.geoms.get(id);
    if (!g) { g = fallbackGeometry(id); this.geoms.set(id, g); }
    if (!g.boundingBox) g.computeBoundingBox();
    return g.boundingBox;
  }
}

function align4(o) { return (o + 3) & ~3; }

function srgbToLinear(c) {
  return c < 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

// ── Заглушка: детерминированная «кристаллическая» форма по хэшу имени ───────
const fbCache = new Map();
function fallbackGeometry(id) {
  if (fbCache.has(id)) return fbCache.get(id);
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  const rnd = mulberry(h >>> 0);
  const geo = new THREE.IcosahedronGeometry(0.45, 1);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const k = 0.72 + rnd() * 0.6;
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * k * 0.9, pos.getZ(i) * k);
  }
  geo.computeVertexNormals();
  const col = new Float32Array(pos.count * 3);
  const c = new THREE.Color().setHSL(rnd(), 0.62, 0.56);
  for (let i = 0; i < pos.count; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingBox();
  fbCache.set(id, geo);
  return geo;
}

function mulberry(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
