import * as THREE from '../../lib/three.module.min.js';
import { Builder, mergeParts, shade } from '../render/Build.js';
import { shirtTexture, faceAtlas, faceUV, FACE_COUNT } from '../render/Materials.js';
import { CH, TOURIST_LOOKS, SHIRT_STYLES } from './Character.js';



/**
 * Гость пляжа. Три меша: «тело + лицо» (общий атлас, alphaTest), «рубашка»
 * (своя печать на каждый фасон) и две анимированные ноги.
 *
 * Раньше турист был кубом с шестью белыми квадратиками вместо гавайки; в
 * оригинале это самая узнаваемая деталь толпы, поэтому рисунок настоящий.
 */

const UV_PLAIN = faceUV(0);

function hairShape(b, look, hy) {
  const c = look.hair;
  const s = CH.headS;
  switch (look.hairStyle) {
    case 'bald':
      break;
    case 'bob':
      b.box(c, 0, hy + s * 0.40, -s * 0.03, s * 1.10, s * 0.36, s * 1.10);
      b.box(c, 0, hy + s * 0.02, -s * 0.40, s * 1.08, s * 0.82, s * 0.30);
      for (const sx of [-1, 1]) {
        b.box(c, sx * s * 0.52, hy + s * 0.02, -s * 0.02, s * 0.16, s * 0.80, s * 1.02);
      }
      break;
    case 'spike':
      b.box(c, 0, hy + s * 0.38, -s * 0.02, s * 1.08, s * 0.30, s * 1.08);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * 6.283;
        b.cone(c, Math.cos(a) * s * 0.30, hy + s * 0.60, Math.sin(a) * s * 0.28 - s * 0.05,
          s * 0.16, s * 0.34, 4, 0.28 * Math.cos(a + 1), a, 0.28 * Math.sin(a));
      }
      break;
    case 'bun':
      b.box(c, 0, hy + s * 0.38, -s * 0.02, s * 1.08, s * 0.32, s * 1.08);
      b.box(c, 0, hy + s * 0.06, -s * 0.42, s * 1.02, s * 0.70, s * 0.26);
      b.sph(c, 0, hy + s * 0.60, -s * 0.36, s * 0.26, 8);
      break;
    case 'curly':
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * 6.283;
        b.sph(i % 2 ? shade(c, 0.88) : c, Math.cos(a) * s * 0.44, hy + s * 0.40 + Math.sin(i) * s * 0.06,
          Math.sin(a) * s * 0.44 - s * 0.04, s * 0.24, 7);
      }
      b.sph(c, 0, hy + s * 0.46, -s * 0.04, s * 0.34, 8);
      break;
    default: // short
      b.box(c, 0, hy + s * 0.38, -s * 0.02, s * 1.07, s * 0.32, s * 1.07);
      b.box(c, 0, hy + s * 0.05, -s * 0.44, s * 1.02, s * 0.66, s * 0.22);
  }
}

function hatShape(b, look, hy) {
  const s = CH.headS;
  const c = look.hatColor ?? 0xf0e0a0;
  switch (look.hat) {
    case 'straw':
      b.cyl(c, 0, hy + s * 0.52, 0, s * 0.50, s * 0.34, 10);
      b.cyl(shade(c, 0.9), 0, hy + s * 0.40, 0, s * 1.05, s * 0.07, 12);
      b.torus(look.hatBand ?? 0xe8483c, 0, hy + s * 0.42, 0, s * 0.50, s * 0.045,
        Math.PI / 2, 0, 0, 12, 5);
      break;
    case 'bucket':
      b.cyl(c, 0, hy + s * 0.50, 0, s * 0.56, s * 0.36, 10);
      b.cone(shade(c, 0.92), 0, hy + s * 0.30, 0, s * 0.92, s * 0.22, 12, Math.PI);
      break;
    case 'cap':
      b.box(c, 0, hy + s * 0.48, -s * 0.02, s * 1.10, s * 0.38, s * 1.10);
      b.box(shade(c, 0.85), 0, hy + s * 0.32, s * 0.72, s * 1.00, s * 0.09, s * 0.56);
      b.sph(shade(c, 1.1), 0, hy + s * 0.66, -s * 0.02, s * 0.09, 6);
      break;
    case 'visor':
      b.torus(c, 0, hy + s * 0.34, 0, s * 0.54, s * 0.07, Math.PI / 2, 0, 0, 12, 5);
      b.box(shade(c, 0.9), 0, hy + s * 0.34, s * 0.70, s * 0.94, s * 0.08, s * 0.52, 0.12, 0, 0);
      break;
    default:
      break;
  }
}

/** Верх: голова, лицо, руки, аксессуары. Всё в одном меше с атласом лиц. */
function buildBody(look) {
  const b = new Builder();
  const cy = CH.hipY + CH.torsoH / 2;
  const hy = CH.hipY + CH.torsoH + CH.headS / 2;
  b.setUV(UV_PLAIN);

  // белая майка под расстёгнутой рубашкой
  b.box(0xf7f5ee, 0, cy, CH.torsoD / 2 + 0.004, CH.torsoW * 0.34, CH.torsoH * 0.99, 0.02);
  // шея
  b.box(look.skin, 0, CH.hipY + CH.torsoH - 0.02, 0, 0.22, 0.12, 0.22);

  // голова
  b.box(look.skin, 0, hy, 0, CH.headS, CH.headS, CH.headS);
  // уши
  for (const sx of [-1, 1]) {
    b.box(shade(look.skin, 0.94), sx * (CH.headS / 2 + 0.02), hy - 0.02, -0.02, 0.05, 0.16, 0.12);
  }
  hairShape(b, look, hy);
  hatShape(b, look, hy);

  // руки: рукав отдельным мешем, тут — открытая кожа и кисть
  const sy = CH.hipY + CH.torsoH - 0.06;
  for (const sx of [-1, 1]) {
    const ax = sx * (CH.torsoW / 2 + CH.armW / 2) + sx * 0.02;
    b.box(look.skin, ax, sy - CH.armH * 0.66, 0, CH.armW * 0.92, CH.armH * 0.58, CH.armD * 0.92, 0, 0, -sx * 0.08);
    b.box(shade(look.skin, 1.04), ax + sx * 0.03, sy - CH.armH * 0.95, 0.01,
      CH.armW * 0.96, CH.armH * 0.20, CH.armD * 0.96);
  }

  // аксессуары
  if (look.acc === 'ring') {
    b.torus(look.accColor ?? 0xff8fae, 0, cy - 0.10, 0.02, 0.56, 0.13, Math.PI / 2, 0, 0, 16, 7);
    b.torus(0xf7f5ee, 0, cy - 0.10, 0.02, 0.56, 0.132, Math.PI / 2, 0.5, 0, 16, 7);
  } else if (look.acc === 'camera') {
    b.box(0x2a3038, 0, cy + 0.02, CH.torsoD / 2 + 0.10, 0.26, 0.18, 0.12);
    b.cyl(0x4a545e, 0, cy + 0.02, CH.torsoD / 2 + 0.19, 0.06, 0.08, 10, Math.PI / 2);
    b.cyl(0x8fd8f0, 0, cy + 0.02, CH.torsoD / 2 + 0.23, 0.045, 0.02, 10, Math.PI / 2);
    for (const sx of [-1, 1]) {
      b.box(0x3a444e, sx * 0.20, cy + 0.24, CH.torsoD / 2 + 0.02, 0.04, 0.36, 0.03, 0, 0, sx * 0.32);
    }
  } else if (look.acc === 'icecream') {
    const hx = (CH.torsoW / 2 + CH.armW / 2) + 0.05;
    b.cone(0xd9a05a, hx, sy - CH.armH * 1.02, 0.10, 0.07, 0.18, 8, Math.PI);
    b.sph(look.accColor ?? 0xffd8e8, hx, sy - CH.armH * 0.86, 0.10, 0.09, 8);
    b.sph(0xfff0b0, hx, sy - CH.armH * 0.76, 0.10, 0.07, 8);
  } else if (look.acc === 'bag') {
    b.box(look.accColor ?? 0xf0a83a, -0.46, cy - 0.16, 0.06, 0.26, 0.30, 0.16);
    b.box(shade(look.accColor ?? 0xf0a83a, 0.85), -0.46, cy - 0.01, 0.06, 0.28, 0.05, 0.18);
    b.box(0xe8e2d4, -0.36, cy + 0.20, 0.04, 0.05, 0.42, 0.04, 0, 0, 0.30);
  }

  // очки на лбу (отдельно от «лица в очках»)
  if (look.shades) {
    b.box(0x1b2028, 0, hy + CH.headS * 0.30, CH.headS / 2 + 0.01, CH.headS * 0.92, 0.09, 0.04);
  }

  // лицо — та же текстура, другая ячейка атласа
  b.setUV(faceUV(1 + (look.face % FACE_COUNT)));
  b.box(0xffffff, 0, hy + 0.01, CH.headS / 2 + 0.006, CH.headS * 0.94, CH.headS * 0.94, 0.008);
  b.setUV(null);

  return mergeParts([...b.groups.values()][0]);
}

/** Рубашка: туловище, лацканы, воротник, рукава */
function buildShirt(look) {
  const b = new Builder();
  const cy = CH.hipY + CH.torsoH / 2;
  const sy = CH.hipY + CH.torsoH - 0.06;
  b.box(0xffffff, 0, cy, -0.01, CH.torsoW, CH.torsoH, CH.torsoD * 0.98);
  // распахнутые полы поверх майки
  for (const sx of [-1, 1]) {
    b.box(0xffffff, sx * CH.torsoW * 0.28, cy, CH.torsoD / 2 + 0.012,
      CH.torsoW * 0.40, CH.torsoH * 0.99, 0.03, 0, 0, sx * 0.05);
  }
  // воротник
  for (const sx of [-1, 1]) {
    b.box(0xffffff, sx * 0.17, CH.hipY + CH.torsoH - 0.07, CH.torsoD / 2 + 0.03,
      0.22, 0.16, 0.05, 0.25, 0, sx * 0.55);
  }
  // короткие рукава
  for (const sx of [-1, 1]) {
    const ax = sx * (CH.torsoW / 2 + CH.armW / 2) + sx * 0.02;
    b.box(0xffffff, ax, sy - CH.armH * 0.20, 0, CH.armW * 1.06, CH.armH * 0.42, CH.armD * 1.06,
      0, 0, -sx * 0.08);
  }
  return mergeParts([...b.groups.values()][0]);
}

/** Нога: шорты сверху, голая голень, шлёпанец */
function buildLeg(look) {
  const b = new Builder();
  b.setUV(UV_PLAIN);
  const h = CH.legH;
  b.box(look.shorts, 0, -h * 0.24, 0, CH.legW * 1.06, h * 0.50, CH.legD * 1.06);
  b.box(shade(look.shorts, 0.86), 0, -h * 0.485, 0, CH.legW * 1.10, h * 0.06, CH.legD * 1.10);
  b.box(look.skin, 0, -h * 0.74, 0, CH.legW * 0.9, h * 0.46, CH.legD * 0.9);
  b.box(look.shoes, 0, -h * 0.955, CH.legD * 0.10, CH.legW * 1.06, h * 0.11, CH.legD * 1.24);
  b.box(shade(look.shoes, 1.15), 0, -h * 0.90, CH.legD * 0.18, CH.legW * 0.5, h * 0.05, CH.legD * 0.5,
    0.4, 0, 0);
  b.setUV(null);
  return mergeParts([...b.groups.values()][0]);
}

export class Tourists {
  /** @param max размер пула: у витрин соседей гостей нужно меньше */
  constructor(scene, max = 10) {
    this.scene = scene;

    this.skinMat = new THREE.MeshLambertMaterial({
      vertexColors: true, map: faceAtlas(), alphaTest: 0.5,
    });
    this.shirtMats = SHIRT_STYLES.map((s) => new THREE.MeshLambertMaterial({
      vertexColors: true, map: shirtTexture(s),
    }));

    this.bodyGeo = TOURIST_LOOKS.map(buildBody);
    this.shirtGeo = TOURIST_LOOKS.map(buildShirt);
    this.legGeo = TOURIST_LOOKS.map(buildLeg);

    this.pool = [];
    for (let i = 0; i < max; i++) {
      const g = new THREE.Group();
      const upper = new THREE.Group();
      const body = new THREE.Mesh(this.bodyGeo[0], this.skinMat);
      const shirt = new THREE.Mesh(this.shirtGeo[0], this.shirtMats[0]);
      body.castShadow = true;
      shirt.castShadow = true;
      upper.add(body, shirt);

      const l1 = new THREE.Group();
      const lm1 = new THREE.Mesh(this.legGeo[0], this.skinMat);
      lm1.castShadow = true;
      l1.add(lm1); l1.position.set(-CH.legW / 2 - 0.01, CH.hipY, 0);
      const l2 = new THREE.Group();
      const lm2 = new THREE.Mesh(this.legGeo[0], this.skinMat);
      lm2.castShadow = true;
      l2.add(lm2); l2.position.set(CH.legW / 2 + 0.01, CH.hipY, 0);

      g.add(upper, l1, l2);
      g.visible = false;
      scene.add(g);
      this.pool.push({
        g, upper, body, shirt, l1, l2, lm1, lm2, active: false, phase: 0,
        state: 'idle', t: 0, path: [], pi: 0, target: null, pal: 0, bob: 0,
      });
    }
    this.spawnT = 3;
    this.route = null;
    this.enabled = false;
  }

  /**
   * route: {entry:{x,z}, exit:{x,z}, y} — общий маршрут.
   * Точка показа может нести свой route: так одни и те же гости обслуживают
   * и витрину игрока, и разбросанные по пляжу витрины соседей.
   */
  setRoute(route) { this.route = route; }

  setPalette(o, idx) {
    o.pal = idx;
    const look = TOURIST_LOOKS[idx];
    o.body.geometry = this.bodyGeo[idx];
    o.shirt.geometry = this.shirtGeo[idx];
    o.shirt.material = this.shirtMats[look.shirt % this.shirtMats.length];
    o.lm1.geometry = this.legGeo[idx];
    o.lm2.geometry = this.legGeo[idx];
    o.g.scale.setScalar(look.size ?? 1);
  }

  update(dt, spots, interval, onPay) {
    if (!this.enabled) {
      for (const o of this.pool) if (o.active) this._despawn(o);
      return;
    }
    this.spawnT -= dt;
    if (this.spawnT <= 0 && spots.length) {
      // при исчерпанном пуле не съедаем интервал: гость (и его чаевые,
      // уже посчитанные экономикой) иначе молча терялся
      this.spawnT = this._spawn(spots) ? interval : 0.15;
    }
    for (const o of this.pool) {
      if (!o.active) continue;
      this._step(o, dt, onPay);
    }
  }

  _spawn(spots) {
    const o = this.pool.find((p) => !p.active);
    if (!o) return false;
    const spot = spots[(Math.random() * spots.length) | 0];
    const route = spot.route || this.route;
    if (!route) return false;
    o.route = route;
    this.setPalette(o, (Math.random() * TOURIST_LOOKS.length) | 0);
    o.active = true;
    o.g.visible = true;
    o.state = 'walk';
    o.t = 0;
    o.bob = Math.random() * 6.28;
    o.target = spot;
    const e = route.entry;
    o.g.position.set(e.x + (Math.random() - 0.5) * 3, route.y, e.z);
    const off = 1.4;
    const ang = Math.random() * Math.PI * 2;
    o.path = [
      { x: spot.x + Math.cos(ang) * off, z: spot.z + Math.sin(ang) * off },
    ];
    o.pi = 0;
    o.speed = 3.0 + Math.random() * 1.4;
    return true;
  }

  _despawn(o) {
    o.active = false;
    o.g.visible = false;
  }

  /**
   * ПОДИУМЫ КАК ПРЕПЯТСТВИЯ.
   *
   * Гость шёл к своей витрине по прямой от лестницы, а подиумы стоят сеткой
   * три на два — по дороге к дальнему ряду он проходил СКВОЗЬ ближний. Тумба
   * по пояс, и ноги в ней видно отлично.
   *
   * Полноценный поиск пути тут не нужен: препятствий шесть, они круглые и
   * стоят редко. Достаточно обойти по касательной то, что оказалось прямо по
   * курсу, и не дать зайти внутрь. У самой цели обход выключаем — гость и
   * должен встать вплотную к тумбе, на которую смотрит.
   */
  setObstacles(list) { this.obstacles = list || null; }

  _avoid(x, z, dx, dz, sp, tgt) {
    const obs = this.obstacles;
    if (!obs) return { x: x + dx * sp, z: z + dz * sp };
    const near = Math.hypot(tgt.x - x, tgt.z - z) < 2.6;
    if (!near) {
      for (const c of obs) {
        const ax = c.x - x, az = c.z - z;
        const ahead = ax * dx + az * dz;
        const dist = Math.hypot(ax, az);
        if (ahead <= 0 || dist > c.r + 2.4) continue;
        // боковое отклонение от линии курса: если тумба почти на ней — обходим
        const side = ax * dz - az * dx;
        if (Math.abs(side) > c.r + 0.7) continue;
        // уводим перпендикулярно курсу в сторону, ПРОТИВОПОЛОЖНУЮ смещению
        // тумбы: тумба чуть правее линии — обходим слева, и наоборот
        const s = side >= 0 ? -1 : 1;
        const px = dz * s, pz = -dx * s;
        dx += px * 1.25;
        dz += pz * 1.25;
        const l = Math.hypot(dx, dz) || 1;
        dx /= l; dz /= l;
        break;
      }
    }
    let nx = x + dx * sp, nz = z + dz * sp;
    for (const c of obs) {
      const ddx = nx - c.x, ddz = nz - c.z;
      const dd = Math.hypot(ddx, ddz);
      if (dd < c.r && dd > 0.001) { nx = c.x + (ddx / dd) * c.r; nz = c.z + (ddz / dd) * c.r; }
    }
    return { x: nx, z: nz };
  }

  _step(o, dt, onPay) {
    const g = o.g;
    if (o.state === 'walk' || o.state === 'leave') {
      const tgt = o.path[o.pi];
      const dx = tgt.x - g.position.x;
      const dz = tgt.z - g.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.35) {
        o.pi++;
        if (o.pi >= o.path.length) {
          if (o.state === 'walk') {
            o.state = 'view';
            o.t = 1.4 + Math.random() * 1.6;
          } else {
            this._despawn(o);
          }
          return;
        }
      } else {
        const sp = o.speed * dt;
        const step = this._avoid(g.position.x, g.position.z, dx / d, dz / d, sp, tgt);
        g.position.x = step.x;
        g.position.z = step.z;
        const want = Math.atan2(dx, dz);
        let da = want - g.rotation.y;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        g.rotation.y += da * Math.min(1, dt * 9);
      }
      o.phase += dt * 9;
      const s = Math.sin(o.phase) * 0.55;
      o.l1.rotation.x = s;
      o.l2.rotation.x = -s;
      // корпус слегка качается в такт шагам
      o.upper.position.y = Math.abs(Math.cos(o.phase)) * 0.035;
      o.upper.rotation.z = -Math.sin(o.phase) * 0.035;
    } else if (o.state === 'view') {
      o.l1.rotation.x *= Math.max(0, 1 - dt * 8);
      o.l2.rotation.x *= Math.max(0, 1 - dt * 8);
      o.bob += dt * 2.2;
      o.upper.position.y += (Math.sin(o.bob) * 0.02 - o.upper.position.y) * Math.min(1, dt * 6);
      o.upper.rotation.z *= Math.max(0, 1 - dt * 6);
      if (o.target) {
        const want = Math.atan2(o.target.x - g.position.x, o.target.z - g.position.z);
        let da = want - g.rotation.y;
        while (da > Math.PI) da -= Math.PI * 2;
        while (da < -Math.PI) da += Math.PI * 2;
        g.rotation.y += da * Math.min(1, dt * 6);
      }
      o.t -= dt;
      if (o.t <= 0) {
        if (o.target && onPay) onPay(o.target, g.position.x, o.route.y + 2.6, g.position.z);
        o.state = 'leave';
        o.pi = 0;
        o.path = [{ x: o.route.exit.x + (Math.random() - 0.5) * 3, z: o.route.exit.z }];
      }
    }
  }

  clear() {
    for (const o of this.pool) this._despawn(o);
    this.spawnT = 2;
  }

  dispose() {
    for (const o of this.pool) this.scene.remove(o.g);
    this.bodyGeo.forEach((g) => g.dispose());
    this.shirtGeo.forEach((g) => g.dispose());
    this.legGeo.forEach((g) => g.dispose());
    this.skinMat.dispose();
    this.shirtMats.forEach((m) => m.dispose());
  }
}
