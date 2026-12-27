import * as THREE from '../../lib/three.module.min.js';

// ── Кэш примитивов ──────────────────────────────────────────────────────────
const geoCache = new Map();

function cached(key, make) {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
}

export const G = {
  box: () => cached('box', () => new THREE.BoxGeometry(1, 1, 1)),
  plane: () => cached('plane', () => new THREE.PlaneGeometry(1, 1)),
  cyl: (seg = 12) => cached('cyl' + seg, () => new THREE.CylinderGeometry(0.5, 0.5, 1, seg)),
  cylOpen: (seg = 12) => cached('cylO' + seg, () => new THREE.CylinderGeometry(0.5, 0.5, 1, seg, 1, true)),
  cone: (seg = 12) => cached('cone' + seg, () => new THREE.ConeGeometry(0.5, 1, seg)),
  sph: (seg = 12) => cached('sph' + seg, () => new THREE.SphereGeometry(0.5, seg, Math.max(6, seg >> 1))),
  torus: (seg = 14, rad = 8) => cached('tor' + seg + '_' + rad,
    () => new THREE.TorusGeometry(0.4, 0.1, rad, seg)),
};

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();

export function trs(px, py, pz, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz);
  _q.setFromEuler(_e);
  return new THREE.Matrix4().compose(
    new THREE.Vector3(px, py, pz), _q, new THREE.Vector3(sx, sy, sz));
}

/**
 * Копит куски геометрии и сливает их в минимум мешей.
 * Куски с одинаковым материалом объединяются в один меш с вершинными цветами.
 */
export class Builder {
  constructor() {
    this.groups = new Map();
    this._uv = null;
  }

  /**
   * Загнать UV последующих деталей в прямоугольник атласа [u0,v0,u1,v1].
   * Так тело и лицо гостя живут в одном меше с одной текстурой.
   */
  setUV(rect) { this._uv = rect; return this; }

  /** @param {THREE.BufferGeometry} geo @param {THREE.Matrix4} m @param {number} color */
  add(geo, m, color, matKey = 'v') {
    let g = this.groups.get(matKey);
    if (!g) { g = []; this.groups.set(matKey, g); }
    g.push({ geo, m, color, uv: this._uv });
    return this;
  }

  /** Быстрые формы */
  box(color, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0, matKey = 'v') {
    return this.add(G.box(), trs(x, y, z, rx, ry, rz, w, h, d), color, matKey);
  }
  cyl(color, x, y, z, r, h, seg = 12, rx = 0, ry = 0, rz = 0, matKey = 'v') {
    return this.add(G.cyl(seg), trs(x, y, z, rx, ry, rz, r * 2, h, r * 2), color, matKey);
  }
  sph(color, x, y, z, r, seg = 12, matKey = 'v') {
    return this.add(G.sph(seg), trs(x, y, z, 0, 0, 0, r * 2, r * 2, r * 2), color, matKey);
  }
  cone(color, x, y, z, r, h, seg = 12, rx = 0, ry = 0, rz = 0, matKey = 'v') {
    return this.add(G.cone(seg), trs(x, y, z, rx, ry, rz, r * 2, h, r * 2), color, matKey);
  }

  /** Тор в плоскости XY (кольцо «лицом» к +Z) */
  torus(color, x, y, z, r, tube, rx = 0, ry = 0, rz = 0, seg = 16, rad = 6, matKey = 'v') {
    const tr = Math.max(0.01, tube / Math.max(0.001, r));
    const g = cached('T' + seg + '_' + rad + '_' + tr.toFixed(3),
      () => new THREE.TorusGeometry(1, tr, rad, seg));
    return this.add(g, trs(x, y, z, rx, ry, rz, r, r, r), color, matKey);
  }

  /** Плоский многоугольник, выдавленный по Z */
  poly(color, pts, depth, x, y, z, rx = 0, ry = 0, rz = 0, s = 1, matKey = 'v') {
    return this.add(polyExtrude(pts, depth), trs(x, y, z, rx, ry, rz, s, s, s), color, matKey);
  }

  /**
   * Перенести содержимое другого Builder'а, применив общее преобразование.
   * Нужно, чтобы одна и та же деталь (лопата, детектор) собиралась и как
   * отдельный меш в руках, и внутри общей смерженной геометрии магазина.
   */
  mergeIn(other, outer, remap = null) {
    for (const [key, parts] of other.groups) {
      const dst = remap ? (remap[key] || key) : key;
      for (const p of parts) {
        const keep = this._uv;
        this._uv = p.uv;
        this.add(p.geo, new THREE.Matrix4().multiplyMatrices(outer, p.m), p.color, dst);
        this._uv = keep;
      }
    }
    return this;
  }

  /** @returns {Map<string, THREE.BufferGeometry>} */
  buildGeometries() {
    const out = new Map();
    for (const [key, parts] of this.groups) out.set(key, mergeParts(parts));
    return out;
  }

  /** @param {Object<string, THREE.Material>} mats */
  build(mats, defaultMat) {
    const group = new THREE.Group();
    for (const [key, parts] of this.groups) {
      const geo = mergeParts(parts);
      const mesh = new THREE.Mesh(geo, mats[key] || defaultMat);
      group.add(mesh);
    }
    return group;
  }

  clear() { this.groups.clear(); }
}

const polyCache = new Map();

/**
 * Выдавливание выпуклого многоугольника по Z. Точки — против часовой стрелки
 * в плоскости XY. Даёт настоящий силуэт (штык лопаты, катушка), которого не
 * добиться коробками, и стоит десяток треугольников.
 */
export function polyExtrude(pts, depth) {
  const key = depth + '|' + pts.map((p) => p[0].toFixed(3) + ',' + p[1].toFixed(3)).join(';');
  const hit = polyCache.get(key);
  if (hit) return hit;

  const n = pts.length;
  const hz = depth / 2;
  const pos = [], nor = [], idx = [];
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p[0]; cy += p[1]; }
  cx /= n; cy /= n;
  const push = (x, y, z, nx, ny, nz) => {
    pos.push(x, y, z); nor.push(nx, ny, nz);
    return pos.length / 3 - 1;
  };
  for (const sgn of [1, -1]) {
    const c = push(cx, cy, hz * sgn, 0, 0, sgn);
    const ring = pts.map((p) => push(p[0], p[1], hz * sgn, 0, 0, sgn));
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n];
      if (sgn > 0) idx.push(c, a, b); else idx.push(c, b, a);
    }
  }
  for (let i = 0; i < n; i++) {
    const p0 = pts[i], p1 = pts[(i + 1) % n];
    const ex = p1[0] - p0[0], ey = p1[1] - p0[1];
    const l = Math.hypot(ex, ey) || 1;
    const nx = ey / l, ny = -ex / l;
    const a = push(p0[0], p0[1], hz, nx, ny, 0);
    const b = push(p1[0], p1[1], hz, nx, ny, 0);
    const c = push(p1[0], p1[1], -hz, nx, ny, 0);
    const d = push(p0[0], p0[1], -hz, nx, ny, 0);
    idx.push(a, c, b, a, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(idx);
  polyCache.set(key, g);
  return g;
}

/** Оттенок цвета: k>1 светлее, k<1 темнее */
export function shade(c, k) {
  const r = Math.max(0, Math.min(255, ((c >> 16) & 255) * k)) | 0;
  const g = Math.max(0, Math.min(255, ((c >> 8) & 255) * k)) | 0;
  const b = Math.max(0, Math.min(255, (c & 255) * k)) | 0;
  return (r << 16) | (g << 8) | b;
}

/** Смешать два цвета */
export function mix(a, b, k) {
  const r = ((a >> 16) & 255) * (1 - k) + ((b >> 16) & 255) * k;
  const g = ((a >> 8) & 255) * (1 - k) + ((b >> 8) & 255) * k;
  const bl = (a & 255) * (1 - k) + (b & 255) * k;
  return ((r | 0) << 16) | ((g | 0) << 8) | (bl | 0);
}

const _nm = new THREE.Matrix3();
const _c = new THREE.Color();

export function mergeParts(parts) {
  let vTotal = 0, iTotal = 0;
  let hasUV = true;
  for (const p of parts) {
    const pos = p.geo.getAttribute('position');
    vTotal += pos.count;
    iTotal += p.geo.index ? p.geo.index.count : pos.count;
    if (!p.geo.getAttribute('uv')) hasUV = false;
  }
  const position = new Float32Array(vTotal * 3);
  const normal = new Float32Array(vTotal * 3);
  const color = new Float32Array(vTotal * 3);
  const uv = hasUV ? new Float32Array(vTotal * 2) : null;
  const IndexArr = vTotal > 65535 ? Uint32Array : Uint16Array;
  const index = new IndexArr(iTotal);

  let vo = 0, io = 0;
  for (const p of parts) {
    const g = p.geo;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const uva = hasUV ? g.getAttribute('uv') : null;
    const n = pos.count;
    _nm.getNormalMatrix(p.m);
    _c.setHex(p.color, THREE.SRGBColorSpace);

    for (let i = 0; i < n; i++) {
      _v.fromBufferAttribute(pos, i).applyMatrix4(p.m);
      position[(vo + i) * 3] = _v.x;
      position[(vo + i) * 3 + 1] = _v.y;
      position[(vo + i) * 3 + 2] = _v.z;
      if (nor) {
        _v.fromBufferAttribute(nor, i).applyMatrix3(_nm).normalize();
        normal[(vo + i) * 3] = _v.x;
        normal[(vo + i) * 3 + 1] = _v.y;
        normal[(vo + i) * 3 + 2] = _v.z;
      }
      color[(vo + i) * 3] = _c.r;
      color[(vo + i) * 3 + 1] = _c.g;
      color[(vo + i) * 3 + 2] = _c.b;
      if (uva) {
        let u = uva.getX(i), v = uva.getY(i);
        if (p.uv) {
          u = p.uv[0] + u * (p.uv[2] - p.uv[0]);
          v = p.uv[1] + v * (p.uv[3] - p.uv[1]);
        }
        uv[(vo + i) * 2] = u;
        uv[(vo + i) * 2 + 1] = v;
      }
    }
    if (g.index) {
      const gi = g.index;
      for (let i = 0; i < gi.count; i++) index[io + i] = gi.getX(i) + vo;
      io += gi.count;
    } else {
      for (let i = 0; i < n; i++) index[io + i] = vo + i;
      io += n;
    }
    vo += n;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  if (uv) geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.computeBoundingSphere();
  return geo;
}

/** Материал для смерженной геометрии с вершинными цветами */
export function vcMaterial(opts = {}) {
  return new THREE.MeshLambertMaterial({ vertexColors: true, ...opts });
}

/** «Светящиеся» детали — неосвещаемый материал, цвет берётся из вершин */
export function glowMaterial(opts = {}) {
  return new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, ...opts });
}

/**
 * Собрать Builder в объект: обычные детали — Lambert, ключ 'glow' — Basic.
 * Всегда Group, чтобы вызывающий код не разбирал два случая.
 */
export function buildObject(b, opts = {}) {
  const g = new THREE.Group();
  for (const [key, parts] of b.groups) {
    const geo = mergeParts(parts);
    const isGlow = key === 'glow';
    const m = new THREE.Mesh(geo, isGlow ? glowMaterial() : vcMaterial(opts));
    m.castShadow = !isGlow;
    m.renderOrder = isGlow ? 1 : 0;
    g.add(m);
  }
  return g;
}

/**
 * Для InstancedMesh с instanceColor материал обязан иметь vertexColors:true,
 * иначе фрагментный шейдер не умножит на цвет. А раз объявлен атрибут color,
 * геометрия обязана его иметь — иначе WebGL подставит (0,0,0) и всё станет чёрным.
 */
export function whiteColors(geo) {
  if (geo.getAttribute('color')) return geo;
  const n = geo.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  arr.fill(1);
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

/**
 * Освободить объект целиком.
 *
 * Общие ресурсы пропускаем. Материалы из кэша Materials.mat() носят и продавцы,
 * и сам игрок: снос построек при смене острова уничтожал их вместе с будкой, а
 * персонаж продолжал ими пользоваться. Комок песка в руке соседа — одна
 * геометрия на всех, и первый же снесённый сосед забирал её у остальных.
 * three.js молча перезаливает такие ресурсы на следующем кадре, поэтому вместо
 * поломки получалась перекомпиляция шейдеров на ровном месте.
 */
export function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.geometry && o.geometry.userData?.shared !== true) o.geometry.dispose();
    if (o.material) {
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of list) {
        if (m.userData?.shared === true) continue;
        if (m.map && m.map.userData?.shared !== true) m.map.dispose?.();
        m.dispose?.();
      }
    }
  });
}
