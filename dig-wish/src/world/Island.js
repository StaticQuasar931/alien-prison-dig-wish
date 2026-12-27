import * as THREE from '../../lib/three.module.min.js';
import { Builder, vcMaterial, trs, mergeParts, disposeObject } from '../render/Build.js';
import { sandTexture } from '../render/Materials.js';
import { WATER_Y } from './Water.js';

// Частота контура. Самая быстрая гармоника формы — 11-я, и на сорока точках
// она шла всего по 3.6 отсчёта на период: нарисованный берег гулял относительно
// расчётного на метр-полтора. Сто двадцать точек — по одиннадцать на период,
// а хорда отходит от кривой на три сантиметра.
const OUT_N = 120;

/**
 * Насколько поджат южный край.
 *
 * Посёлок с участками стоит на северном берегу, а всё, что южнее каната, —
 * зона раскопок и дорога к кораблю. В прежних пропорциях туда уходило почти
 * сто метров пустого песка: игрок шёл дольше, чем копал. Сжимаем ТОЛЬКО юг и
 * плавно — по синусу угла, чтобы силуэт остался островом, а не полукругом.
 */
const SOUTH = 0.34;

/**
 * Куда ставить острова на горизонте. Угол отсчитывается как atan2(z, x), то
 * есть π/2 — это юг: берег, где стоят корабль и капитан. Первые три силуэта
 * держат южный сектор, остальные разведены по кругу, чтобы море не обрывалось
 * пустотой ни в одну сторону.
 */
const HORIZON_ANGLES = [0.62, 1.30, 2.10, 3.05, 4.30, 5.55];

/** Чем «зарос» горизонтный остров — по набору декора зоны */
const HILL_CAP = {
  palm: 0x3fae4a, pirate: 0x2f8f3c, coral: 0x4fc0a0, retro: 0x2fe0e8,
  volcano: 0x4a3a34, ice: 0xe6f6ff, ruins: 0x6f9a5a, crater: 0x6a5a94,
};

/** Радиус острова по углу */
function radiusAt(a, seed, rx, rz) {
  const w = 1
    + 0.070 * Math.sin(3 * a + seed)
    + 0.048 * Math.sin(5 * a + seed * 2.1)
    + 0.030 * Math.sin(7 * a + seed * 3.7)
    + 0.018 * Math.sin(11 * a + seed * 1.3);
  const s = 1 - SOUTH * Math.max(0, Math.sin(a));
  return { x: Math.cos(a) * rx * w * s, z: Math.sin(a) * rz * w * s };
}

/**
 * Точка БЕРЕГА в направлении a — контур строится по ней.
 *
 * radiusAt() возвращает параметрическую точку эллипса, и при rx ≠ rz угол
 * параметра не равен полярному: точка «под 45°» лежит на самом деле под 40°.
 * Контур рисовался по параметру, а contains() сравнивал длины по полярному
 * углу — и на диагоналях острова расчётная суша уходила от нарисованного песка
 * на семь метров. У пирса это было видно прямо в кадре: игрок сходил с пляжа и
 * шагал к сходням по открытой воде. Считаем берег в полярных координатах —
 * тогда песок ровно там, где земля.
 */
function shorePoint(a, seed, rx, rz) {
  const r = radiusAt(a, seed, rx, rz);
  const R = Math.hypot(r.x, r.z);
  return { x: Math.cos(a) * R, z: Math.sin(a) * R };
}

export class Island {
  /**
   * @param {THREE.Scene} scene
   * @param {object} zone
   */
  constructor(scene, zone) {
    this.scene = scene;
    this.zone = zone;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.seed = zone.id * 1.732;
    this.rx = 118;
    this.rz = 94;

    this.poly = [];
    for (let i = 0; i < OUT_N; i++) {
      const a = (i / OUT_N) * Math.PI * 2;
      this.poly.push(shorePoint(a, this.seed, this.rx, this.rz));
    }

    this._buildTerrain();
    this._buildShore();
    this._buildHorizon();
    this.decorGroup = new THREE.Group();
    this.group.add(this.decorGroup);
  }

  /**
   * ОСТРОВА НА ГОРИЗОНТЕ.
   *
   * Море до самого края кадра — пустая синяя стена: непонятно, куда вообще
   * плывёт корабль и зачем. Раньше ответом были четыре плиты из коробок —
   * издалека они читались как баржи, а не как земля.
   *
   * Теперь каждый силуэт собран как настоящий остров: белая полоса прибоя,
   * песчаная коса, гора с зелёной шапкой, пальмы по гребню, а у двух — маяк и
   * скальная арка. Всё это плоские выдавленные многоугольники без света и
   * теней, слитые в ОДНУ геометрию: шесть островов стоят игре один вызов
   * отрисовки и полторы тысячи треугольников.
   *
   * Углы подобраны, а не разбросаны. Три силуэта стоят в ЮЖНОЙ половине
   * горизонта — ровно там, куда игрок смотрит от корабля и капитана, решая,
   * плыть ли дальше. Без этого «острова» оказывались за спиной у того
   * единственного места, ради которого затевались.
   */
  _buildHorizon() {
    const z = this.zone;
    const fog = new THREE.Color(z.fog);
    let seed = (z.id * 9781) | 0;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    // цвет «сквозь дымку»: часть тумана запекаем в вершины, остальное доберёт
    // настоящий FogExp2 — так силуэт не пропадает даже на высоком качестве,
    // где плотность тумана вчетверо ниже
    const haze = (c, k = 0.20) => new THREE.Color(c).lerp(fog, k).getHex();

    const sandC = haze(z.sand, 0.26);
    const cliffC = haze(shade(z.sand, 0.66));
    const landC = haze(shade(z.sand, 0.80), 0.24);
    const capC = haze(HILL_CAP[z.decor] || 0x3fae4a);
    const palmC = haze(shade(HILL_CAP[z.decor] || 0x3fae4a, 0.82), 0.24);
    const trunkC = haze(shade(z.sand, 0.55), 0.26);
    const rockC = haze(z.rocks || 0x9a9484, 0.24);
    const surfC = haze(0xffffff, 0.20);
    // отмель вокруг горизонтного острова — та же схема, что у берега главного:
    // сначала широкая светлая вода, потом узкая белая пена. Прежняя одинокая
    // белая плита читалась не прибоем, а подставкой, на которой остров стоит.
    const shoalC = haze(new THREE.Color(z.water).lerp(new THREE.Color(0xffffff), 0.5).getHex(), 0.18);

    const master = new Builder();
    for (let k = 0; k < HORIZON_ANGLES.length; k++) {
      const a = HORIZON_ANGLES[k] + (rnd() - 0.5) * 0.22;
      const dist = 195 + rnd() * 70;
      const w = 52 + rnd() * 46;
      const h = 13 + rnd() * 12;
      const D = 14 + rnd() * 8;                 // толщина: силуэт не должен быть бумажным
      const b = new Builder();

      // Отмель и прибой у подошвы: из-за них остров «стоит в воде», а не лежит
      // на ней. Шестиугольники, а не коробки: у коробки на краях острова
      // остаются прямые углы, и с берега это читается плитой-подставкой.
      // Поворот на −90° вокруг X кладёт выдавленный контур горизонтально.
      b.poly(shoalC, [
        [-w * 0.76, 0], [-w * 0.60, -D * 1.15], [w * 0.66, -D * 1.15],
        [w * 0.82, 0], [w * 0.66, D * 1.15], [-w * 0.60, D * 1.15],
      ], 0.28, 0, 0.14, 0, -Math.PI / 2, 0, 0);
      b.poly(surfC, [
        [-w * 0.68, 0], [-w * 0.55, -D * 0.58], [w * 0.62, -D * 0.58],
        [w * 0.74, 0], [w * 0.62, D * 0.58], [-w * 0.55, D * 0.58],
      ], 0.30, 0, 0.30, 0, -Math.PI / 2, 0, 0);
      // песчаная коса
      b.poly(sandC, [
        [-w * 0.60, -0.5], [-w * 0.46, h * 0.13], [w * 0.48, h * 0.11], [w * 0.66, -0.5],
      ], D * 0.6, 0, 0, D * 0.34);
      // тело горы
      b.poly(cliffC, [
        [-w * 0.50, 0], [-w * 0.31, h * 0.54], [-w * 0.09, h * 0.97],
        [w * 0.13, h * 0.93], [w * 0.34, h * 0.50], [w * 0.50, 0],
      ], D, 0, 0, 0);
      // вторая вершина пониже: два горба читаются островом, один — холмом
      b.poly(landC, [
        [w * 0.16, 0], [w * 0.30, h * 0.42], [w * 0.47, h * 0.56],
        [w * 0.63, h * 0.28], [w * 0.72, 0],
      ], D * 0.78, 0, 0, D * 0.14);
      // зелёная шапка поверх склона
      b.poly(capC, [
        [-w * 0.34, h * 0.30], [-w * 0.10, h * 0.86], [w * 0.12, h * 0.82], [w * 0.30, h * 0.34],
      ], D * 0.5, 0, 0, D * 0.36);

      // пальмы по гребню
      const ridgeAt = (px) => {
        const t = Math.min(1, Math.abs(px) / (w * 0.5));
        return Math.max(h * 0.14, h * (0.95 - 0.86 * t * t));
      };
      const n = 3 + ((rnd() * 4) | 0);
      for (let i = 0; i < n; i++) {
        const px = (rnd() - 0.5) * w * 0.7;
        const ph = h * (0.16 + rnd() * 0.13);
        // ridgeAt — парабола по гребню, а сам гребень ломаный: на краях парабола
        // проходит выше силуэта, и пальма повисала бы над горой. Заглубляем.
        const base = ridgeAt(px) - ph * 0.4;
        b.box(trunkC, px, base + ph * 0.5, D * 0.4, w * 0.011, ph, w * 0.011);
        b.box(palmC, px, base + ph, D * 0.4, ph * 1.6, ph * 0.15, ph * 0.5);
        b.box(palmC, px, base + ph * 0.84, D * 0.4, ph * 1.0, ph * 0.13, ph * 0.42, 0, 0.8, 0);
      }

      // МАЯК на южном острове — единственная рукотворная деталь на горизонте:
      // она превращает «земля» в «туда можно приплыть».
      if (k === 1) {
        const lx = -w * 0.26;
        const lh = h * 0.66;
        const base = ridgeAt(lx) - h * 0.06;
        b.cyl(surfC, lx, base + lh / 2, D * 0.42, w * 0.021, lh, 8);
        for (let i = 0; i < 3; i++) {
          b.cyl(haze(0xe8483c, 0.26), lx, base + lh * (0.2 + 0.3 * i), D * 0.42,
            w * 0.023, lh * 0.1, 8);
        }
        b.box(haze(0xfff0a8, 0.12), lx, base + lh + h * 0.05, D * 0.42,
          w * 0.042, h * 0.08, w * 0.042);
        b.cone(rockC, lx, base + lh + h * 0.15, D * 0.42, w * 0.034, h * 0.09, 8);
      }
      // СКАЛЬНАЯ АРКА сбоку от соседнего — знакомый по открыткам силуэт. Оба
      // приметных острова (маяк и арка) стоят в южном секторе: именно его игрок
      // рассматривает от сходней, решая, стоит ли платить за новый берег.
      if (k === 2) {
        const ax = w * 0.72;
        b.box(rockC, ax - w * 0.07, h * 0.17, D * 0.36, w * 0.05, h * 0.34, D * 0.42);
        b.box(rockC, ax + w * 0.07, h * 0.14, D * 0.36, w * 0.05, h * 0.28, D * 0.42);
        b.box(rockC, ax, h * 0.34, D * 0.36, w * 0.23, h * 0.07, D * 0.42, 0, 0, -0.07);
      }
      // мелкие скалы у подошвы — масштаб острова сразу становится понятен
      for (let i = 0; i < 3; i++) {
        const rx = (rnd() - 0.5) * w * 1.3;
        const rh = h * (0.05 + rnd() * 0.07);
        b.box(rockC, rx, rh * 0.45, D * (0.5 + rnd() * 0.2), rh * 2.2, rh, rh * 1.8, 0, rnd(), 0);
      }

      // Локальный +Z разворачиваем НА игрока: выдавливание идёт вдоль луча
      // зрения, и силуэт виден плашмя, а не с ребра.
      master.mergeIn(b, trs(
        Math.cos(a) * dist, WATER_Y, Math.sin(a) * dist,
        0, Math.atan2(-Math.cos(a), -Math.sin(a)), 0
      ));
    }

    const mesh = new THREE.Mesh(
      mergeParts(master.groups.get('v')),
      new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })
    );
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;   // общая сфера охватывает весь горизонт — отсекать нечего
    mesh.renderOrder = -6;
    this.group.add(mesh);
    master.clear();
  }

  _buildTerrain() {
    const shape = new THREE.Shape();
    this.poly.forEach((p, i) => (i === 0 ? shape.moveTo(p.x, p.z) : shape.lineTo(p.x, p.z)));
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 6, bevelEnabled: false, curveSegments: 1 });
    geo.rotateX(Math.PI / 2);
    geo.translate(0, 0, 0);
    geo.computeVertexNormals();

    const tex = sandTexture(this.zone.sand, this.zone.sandDark);
    tex.repeat.set(1 / 9, 1 / 9);
    this.mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex }));
    this.mesh.receiveShadow = true;
    this.group.add(this.mesh);
  }

  /**
   * Кольцо по контуру берега со смещением наружу на d0…d1 МЕТРОВ.
   *
   * Смещение метрическое, а не в долях радиуса: остров вытянут (118×94) и
   * поджат с юга, поэтому «плюс три процента» давало отмель в шесть метров у
   * западного мыса и в полтора у южного — полосу было видно, что она нарисована
   * по формуле, а не намыта морем.
   */
  _ring(d0, d1, y, color, opacity, order) {
    const at = (p, d) => {
      const l = Math.hypot(p.x, p.z) || 1;
      const k = (l + d) / l;
      return { x: p.x * k, z: p.z * k };
    };
    const outer = new THREE.Shape();
    const inner = new THREE.Path();
    const n = OUT_N;
    for (let i = 0; i < n; i++) {
      const p = at(this.poly[i], d1);
      i === 0 ? outer.moveTo(p.x, p.z) : outer.lineTo(p.x, p.z);
    }
    for (let i = n - 1; i >= 0; i--) {
      const p = at(this.poly[i], d0);
      i === n - 1 ? inner.moveTo(p.x, p.z) : inner.lineTo(p.x, p.z);
    }
    outer.holes.push(inner);
    const geo = new THREE.ShapeGeometry(outer, 1);
    // ShapeGeometry лежит в плоскости XY лицом к +Z. Поворот на +90° вокруг X
    // кладёт её горизонтально, но лицевая сторона при этом смотрит ВНИЗ — с
    // односторонним материалом кольцо просто отсекается и его не видно ни с
    // берега, ни с воздуха. Ровно поэтому прежняя «пена» не рисовалась вообще.
    // Обратный поворот тут не годится: он зеркалит контур по z, а остров
    // несимметричен (юг поджат).
    geo.rotateX(Math.PI / 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide,
    }));
    mesh.position.y = y;
    mesh.renderOrder = order;
    this.group.add(mesh);
    return mesh;
  }

  /**
   * БЕРЕГОВАЯ ЛИНИЯ.
   *
   * Раньше остров был жёлтым блином на синей плоскости: одна белая полоска
   * пены — и всё. Издалека (а именно так его видно от корабля) это не читалось
   * островом вовсе, потому что настоящий остров узнают не по силуэту суши, а по
   * ореолу мелководья вокруг неё.
   *
   * Пять колец, от воды к суше: мягкий внешний ореол, бирюзовая отмель, широкая
   * пена, яркая кромка прибоя и полоса мокрого песка уже на берегу.
   *
   * ВЫСОТЫ ВЫШЕ ГРЕБНЯ ВОЛНЫ. Вершинный шейдер воды поднимает её на 0.38 м, и
   * прежняя пена на +0.09 просто тонула в каждой второй волне — кольцо
   * разрывалось на куски. Всё, что лежит на воде, поднято на 0.38…0.5.
   */
  _buildShore() {
    const z = this.zone;
    const w = new THREE.Color(z.water);
    const shelf = w.clone().lerp(new THREE.Color(0xffffff), 0.46).getHex();
    const halo = w.clone().lerp(new THREE.Color(0xffffff), 0.20).getHex();
    this._ring(15, 34, WATER_Y + 0.38, halo, 0.22, -9);
    this._ring(-2, 18, WATER_Y + 0.40, shelf, 0.40, -8);
    this._ring(-1.5, 3.2, WATER_Y + 0.46, 0xffffff, 0.5, -5);
    this._ring(-0.6, 1.3, WATER_Y + 0.50, 0xffffff, 0.85, -4);
    // мокрый песок — единственное кольцо на суше, поэтому и высота от неё
    this._ring(-3.4, 0, 0.012, z.sandDark, 0.5, -3);
  }

  /**
   * Расставить декор. blocked — список {x,z,r} куда нельзя ставить.
   */
  buildDecor(blocked, rng) {
    const z = this.zone;
    const sets = DECOR_SETS[z.decor] || DECOR_SETS.palm;
    for (const set of sets) {
      const geo = set.make(z);
      const count = set.count;
      const mesh = new THREE.InstancedMesh(geo, vcMaterial(set.flat ? { flatShading: true } : {}), count);
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
      let placed = 0, guard = 0;
      const mtx = new THREE.Matrix4();
      while (placed < count && guard++ < count * 40) {
        const a = rng() * Math.PI * 2;
        const t = set.edge ? 0.72 + rng() * 0.26 : rng();
        // t — доля пути до берега: у edge-декора это ровно прибрежная полоса
        const rr = shorePoint(a, this.seed, this.rx, this.rz);
        const x = rr.x * t;
        const zz = rr.z * t;
        if (!this.contains(x, zz, 5)) continue;
        let bad = false;
        for (const b of blocked) {
          const dx = x - b.x, dz = zz - b.z;
          if (dx * dx + dz * dz < b.r * b.r) { bad = true; break; }
        }
        if (bad) continue;
        const s = set.smin + rng() * (set.smax - set.smin);
        mtx.compose(
          new THREE.Vector3(x, set.y || 0, zz),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rng() * Math.PI * 2, 0)),
          new THREE.Vector3(s, s * (0.85 + rng() * 0.35), s)
        );
        mesh.setMatrixAt(placed++, mtx);
      }
      mesh.count = placed;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      this.decorGroup.add(mesh);
    }
  }

  /** Точка внутри острова с отступом от края */
  contains(x, z, margin = 0) {
    const a = Math.atan2(z, x);
    const r = radiusAt(a, this.seed, this.rx, this.rz);
    const rl = Math.hypot(r.x, r.z);
    const pl = Math.hypot(x, z);
    return pl <= rl - margin;
  }

  /** Ближайшая точка внутри (для ограничения движения) */
  clampInside(v, margin = 3) {
    if (this.contains(v.x, v.z, margin)) return false;
    const a = Math.atan2(v.z, v.x);
    const r = radiusAt(a, this.seed, this.rx, this.rz);
    const rl = Math.max(4, Math.hypot(r.x, r.z) - margin);
    v.x = Math.cos(a) * rl;
    v.z = Math.sin(a) * rl;
    return true;
  }

  dispose() {
    // общий disposeObject: он уважает userData.shared и чистит текстуры —
    // самописный обход убил бы общий кэшированный материал, появись он
    // в декоре при будущих правках
    disposeObject(this.group);
    this.scene.remove(this.group);
  }
}

// ── Строители декора ────────────────────────────────────────────────────────

function makePalm(trunkC, leafC, leafC2) {
  const b = new Builder();
  const seg = 5;
  let x = 0, y = 0, lean = 0.11;
  for (let i = 0; i < seg; i++) {
    const h = 1.15;
    x += lean * h;
    b.cyl(i % 2 ? trunkC : shade(trunkC, 0.92), x - lean * h * 0.5, y + h / 2, 0, 0.26 - i * 0.028, h, 7, 0, 0, -lean);
    y += h;
  }
  // крона
  const top = new THREE.Vector3(x, y, 0);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    const c = i % 2 ? leafC : leafC2;
    b.add(new THREE.BoxGeometry(1, 1, 1),
      trs(top.x + Math.cos(a) * 0.86, top.y + 0.04, top.z + Math.sin(a) * 0.86,
        0, -a, -0.32, 1.9, 0.12, 0.62), c);
    b.add(new THREE.BoxGeometry(1, 1, 1),
      trs(top.x + Math.cos(a) * 1.6, top.y - 0.42, top.z + Math.sin(a) * 1.6,
        0, -a, -0.72, 1.05, 0.1, 0.42), c);
  }
  // кокосы
  b.sph(0x6a4b2a, top.x + 0.2, top.y - 0.2, top.z + 0.15, 0.15, 7);
  b.sph(0x6a4b2a, top.x - 0.18, top.y - 0.24, top.z - 0.12, 0.13, 7);
  return mergeBuilder(b);
}

function makeRock(c, flat = true) {
  const b = new Builder();
  b.add(new THREE.IcosahedronGeometry(0.5, 0), trs(0, 0.32, 0, 0.3, 0.7, 0.2, 1.6, 1.05, 1.35), c);
  b.add(new THREE.IcosahedronGeometry(0.5, 0), trs(0.5, 0.2, 0.35, 0.9, 0.2, 1.1, 0.85, 0.7, 0.8), shade(c, 0.88));
  return mergeBuilder(b);
}

function makeCrystal(c1, c2) {
  const b = new Builder();
  b.cone(c1, 0, 0.95, 0, 0.42, 1.9, 6);
  b.cone(c2, 0.42, 0.55, 0.18, 0.26, 1.1, 6, 0, 0, 0.28);
  b.cone(c2, -0.36, 0.45, -0.22, 0.22, 0.9, 6, 0, 0, -0.32);
  return mergeBuilder(b);
}

function makeColumn(c1, c2) {
  const b = new Builder();
  b.box(c2, 0, 0.14, 0, 1.5, 0.28, 1.5);
  b.cyl(c1, 0, 1.6, 0, 0.44, 2.9, 10);
  b.box(c2, 0, 3.15, 0, 1.25, 0.3, 1.25);
  return mergeBuilder(b);
}

function makeWreck(c1, c2) {
  const b = new Builder();
  b.box(c1, 0, 1.1, 0, 0.42, 2.4, 0.42, 0.16, 0.3, 0.1);
  b.box(c2, 0, 0.25, 0.6, 2.6, 0.24, 0.5, 0, 0.2, 0.03);
  b.box(c2, 0.3, 0.42, -0.5, 2.2, 0.22, 0.45, 0, -0.35, -0.05);
  return mergeBuilder(b);
}

function makeIceberg(c1, c2) {
  const b = new Builder();
  b.add(new THREE.ConeGeometry(0.5, 1, 5), trs(0, 0.9, 0, 0, 0.4, 0.06, 2.6, 1.8, 2.2), c1);
  b.add(new THREE.ConeGeometry(0.5, 1, 5), trs(0.9, 0.55, 0.5, 0, 1.1, -0.1, 1.5, 1.1, 1.3), c2);
  return mergeBuilder(b);
}

function mergeBuilder(b) {
  const m = b.buildGeometries();
  return m.values().next().value;
}

function shade(c, k) {
  const r = Math.min(255, ((c >> 16) & 255) * k) | 0;
  const g = Math.min(255, ((c >> 8) & 255) * k) | 0;
  const bl = Math.min(255, (c & 255) * k) | 0;
  return (r << 16) | (g << 8) | bl;
}

const DECOR_SETS = {
  palm: [
    { make: () => makePalm(0xa9743f, 0x3fae4a, 0x59c95f), count: 30, smin: 0.75, smax: 1.15, edge: true },
    { make: (z) => makeRock(z.rocks), count: 34, smin: 0.5, smax: 1.15, flat: true },
  ],
  pirate: [
    { make: () => makePalm(0x8a5f34, 0x2f8f3c, 0x49a94e), count: 24, smin: 0.75, smax: 1.1, edge: true },
    { make: (z) => makeRock(z.rocks), count: 36, smin: 0.5, smax: 1.2, flat: true },
    { make: () => makeWreck(0x5a3f24, 0x6d4c2c), count: 12, smin: 0.9, smax: 1.8 },
  ],
  coral: [
    { make: () => makeCrystal(0xff8fae, 0xff5f8f), count: 24, smin: 0.6, smax: 1.3 },
    { make: () => makeCrystal(0xffb44a, 0xff8a2a), count: 18, smin: 0.5, smax: 1.1 },
    { make: (z) => makeRock(z.rocks), count: 30, smin: 0.5, smax: 1.1, flat: true },
    { make: () => makePalm(0xa9743f, 0x3fae4a, 0x59c95f), count: 12, smin: 0.7, smax: 1.05, edge: true },
  ],
  retro: [
    { make: () => makePalm(0xb96cf0, 0x2fe0e8, 0xff6fd8), count: 24, smin: 0.75, smax: 1.15, edge: true },
    { make: () => makeCrystal(0xff5fd0, 0x9c3fe0), count: 16, smin: 0.6, smax: 1.2 },
    { make: (z) => makeRock(z.rocks), count: 24, smin: 0.5, smax: 1.05, flat: true },
  ],
  volcano: [
    { make: (z) => makeRock(z.rocks), count: 50, smin: 0.6, smax: 1.7, flat: true },
    { make: () => makeCrystal(0xff5a2a, 0xc42a10), count: 22, smin: 0.6, smax: 1.5 },
    { make: () => makeWreck(0x2a2420, 0x3a332c), count: 10, smin: 0.9, smax: 1.6 },
  ],
  ice: [
    { make: () => makeIceberg(0xe6f6ff, 0xb8dcf0), count: 30, smin: 0.8, smax: 1.7, flat: true },
    { make: () => makeCrystal(0xcfeeff, 0x8fd4f5), count: 24, smin: 0.7, smax: 1.6 },
    { make: (z) => makeRock(z.rocks), count: 22, smin: 0.5, smax: 1.05, flat: true },
  ],
  ruins: [
    { make: () => makeColumn(0xe4dfcc, 0xcfc8ae), count: 22, smin: 0.9, smax: 1.7 },
    { make: (z) => makeRock(z.rocks), count: 32, smin: 0.5, smax: 1.25, flat: true },
    { make: () => makePalm(0x8a7050, 0x6f9a5a, 0x84ad68), count: 14, smin: 0.7, smax: 1.0, edge: true },
  ],
  crater: [
    { make: (z) => makeRock(z.rocks), count: 46, smin: 0.6, smax: 1.8, flat: true },
    { make: () => makeCrystal(0xb08cff, 0x6a3fd0), count: 26, smin: 0.7, smax: 1.8 },
    { make: () => makeIceberg(0x6a5a94, 0x51446f), count: 14, smin: 0.9, smax: 2.0, flat: true },
  ],
};
