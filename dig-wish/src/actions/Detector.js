import * as THREE from '../../lib/three.module.min.js';
import { DETECTORS } from '../data/gear.js';
import { rollTier, TIERS } from '../data/treasure.js';

const SPAWN_MIN = 6;
const SPAWN_MAX = 26;
const DESPAWN = 38;
export const DIG_RANGE = 3.0;
/** Сколько лучей держим в пуле: столько кладов может светиться разом */
const BEAMS = 10;
const WHITE = new THREE.Color(0xffffff);

let beamTex = null;
/** Вертикальный градиент прозрачности для луча-подсказки */
function beamFade() {
  if (beamTex) return beamTex;
  const c = document.createElement('canvas');
  c.width = 4; c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 64, 0, 0);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 64);
  beamTex = new THREE.CanvasTexture(c);
  beamTex.colorSpace = THREE.SRGBColorSpace;
  beamTex.userData.shared = true;
  return beamTex;
}

let poolTex = null;
/**
 * Пятно света на песке под кладом: мягкая заливка и чёткая кромка.
 *
 * Столб света сам по себе класс не выдаёт. Под ногами он тонкий, издалека —
 * далеко от точки, а на светлом песке любой полупрозрачный столб выцветает.
 * Круг лежит РОВНО там, где копать, и держит цвет на любой дистанции: это он,
 * а не луч, отвечает на вопрос «какого качества клад».
 */
function poolFade() {
  if (poolTex) return poolTex;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grad.addColorStop(0.00, 'rgba(255,255,255,.78)');
  grad.addColorStop(0.46, 'rgba(255,255,255,.50)');
  grad.addColorStop(0.72, 'rgba(255,255,255,.32)');
  grad.addColorStop(0.80, 'rgba(255,255,255,1)');     // кромка: круг не расплывается
  grad.addColorStop(0.87, 'rgba(255,255,255,.20)');
  grad.addColorStop(1.00, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, S, S);
  poolTex = new THREE.CanvasTexture(c);
  poolTex.colorSpace = THREE.SRGBColorSpace;
  poolTex.userData.shared = true;
  return poolTex;
}

let starTex = null;
/** Метка маяка: четырёхлучевая звезда в тёмной обводке и мягкий ореол */
function starSprite() {
  if (starTex) return starTex;
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const halo = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  halo.addColorStop(0.00, 'rgba(255,255,255,.55)');
  halo.addColorStop(0.38, 'rgba(255,255,255,.16)');
  halo.addColorStop(1.00, 'rgba(255,255,255,0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, S, S);
  // Обводка почти чёрная. Материал УМНОЖАЕТ текстуру на цвет класса, поэтому
  // белое тело станет цветным, а тёмный контур останется тёмным — звезда не
  // растворится ни в светлом небе, ни в облаке.
  const P = [[0.5, 0.04], [0.60, 0.40], [0.96, 0.5], [0.60, 0.60],
    [0.5, 0.96], [0.40, 0.60], [0.04, 0.5], [0.40, 0.40]];
  g.beginPath();
  g.moveTo(P[0][0] * S, P[0][1] * S);
  for (let i = 1; i < P.length; i++) g.lineTo(P[i][0] * S, P[i][1] * S);
  g.closePath();
  g.lineJoin = 'round';
  g.lineWidth = 11;
  g.strokeStyle = '#0b1a24';
  g.stroke();
  g.fillStyle = '#ffffff';
  g.fill();
  starTex = new THREE.CanvasTexture(c);
  starTex.colorSpace = THREE.SRGBColorSpace;
  starTex.userData.shared = true;
  return starTex;
}

/**
 * МАЯК ОБЪЯВЛЕННОГО КЛАДА.
 *
 * Объявленный клад живёт 36 секунд, а зона раскопок — 96 на 74 метра. Значит,
 * заметить его надо не «когда добежишь», а в ту же секунду, с любого конца
 * пляжа и из любого положения камеры. Обычный луч на это не годится: 62 см
 * ширины со ста метров — это два пикселя, и его ещё съедает туман.
 *
 * Маяк отвечает на три разных расстояния РАЗНЫМИ средствами:
 *
 *   • ЗВЕЗДА В НЕБЕ на тридцати метрах — размер держится постоянным на экране
 *     (масштаб растёт вместе с дистанцией до камеры), туман и проверка глубины
 *     выключены. Её видно поверх пальм, построек и холмов, и она не мельчает,
 *     как ни отходи. Это ответ на «где вообще».
 *   • СТОЛБ из двух вложенных труб — узкое яркое ядро и широкий бледный ореол.
 *     Ореол даёт объём на средней дистанции, ядро — точность на ближней.
 *   • ВОЛНЫ ПО ПЕСКУ и пятно под ними — ответ на «куда именно бить лопатой»,
 *     когда игрок уже подбежал и смотрит под ноги.
 *
 * Пульс ускоряется по мере того, как время выходит: последние секунды маяк
 * бьётся вдвое чаще. Всё это живёт 36 секунд раз в 4…30 минут, поэтому шесть
 * объектов в сцене всё остальное время просто выключены.
 */
class EventBeacon {
  constructor(scene) {
    this.scene = scene;
    this.t = 0;
    this.group = new THREE.Group();
    this.group.visible = false;
    scene.add(this.group);

    const column = (rBot, opacity, order) => {
      const geo = new THREE.CylinderGeometry(1, rBot, 1, 18, 1, true);
      geo.translate(0, 0.5, 0);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
        map: beamFade(), transparent: true, opacity, depthWrite: false,
        side: THREE.DoubleSide, fog: false,
      }));
      m.renderOrder = order;
      this.group.add(m);
      return m;
    };
    this.halo = column(0.34, 0.16, 5);
    this.core = column(0.30, 0.46, 6);

    this.pool = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({
        map: poolFade(), transparent: true, opacity: 0.85, depthWrite: false, fog: false,
      }));
    this.pool.renderOrder = 4;
    this.group.add(this.pool);

    const ringGeo = new THREE.RingGeometry(0.84, 1.0, 44);
    ringGeo.rotateX(-Math.PI / 2);
    this.ringGeo = ringGeo;
    this.waves = [];
    for (let i = 0; i < 2; i++) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
        transparent: true, opacity: 0, depthWrite: false, fog: false,
      }));
      m.renderOrder = 6;
      this.group.add(m);
      this.waves.push(m);
    }

    this.star = new THREE.Sprite(new THREE.SpriteMaterial({
      map: starSprite(), transparent: true, depthTest: false, depthWrite: false,
      fog: false, opacity: 0.95,
    }));
    this.star.renderOrder = 780;
    this.group.add(this.star);
  }

  hide() { this.group.visible = false; }

  /** @param ev цель-событие из Detector, @param k доля прожитого времени 0…1 */
  update(dt, ev, camera) {
    if (!ev) { this.group.visible = false; return; }
    this.group.visible = true;
    const col = ev.tier.color;
    const life = Math.max(0.001, ev.life || 1);
    const spent = Math.min(1, (ev.age || 0) / life);
    // к концу жизни пульс ускоряется вдвое — время видно, не глядя на полосу
    this.t += dt * (1 + spent * 1.1);
    const puls = 0.5 + 0.5 * Math.sin(this.t * 3.4);

    this.group.position.set(ev.x, 0, ev.z);
    this.core.rotation.y += dt * 0.55;
    this.halo.rotation.y -= dt * 0.32;
    this.core.scale.set(1.45, 32 + puls * 3.5, 1.45);
    this.halo.scale.set(4.0 + puls * 0.5, 40, 4.0 + puls * 0.5);
    this.core.material.color.setHex(col);
    this.halo.material.color.setHex(col);
    this.core.material.opacity = 0.40 + puls * 0.14;

    const pw = 5.0 + puls * 0.5;
    this.pool.position.y = 0.05;
    this.pool.scale.set(pw, 1, pw);
    this.pool.material.color.setHex(col);

    for (let i = 0; i < this.waves.length; i++) {
      const w = this.waves[i];
      const ph = ((this.t * 0.55) + i * 0.5) % 1;
      const r = 1.6 + ph * 7.4;
      w.position.y = 0.07;
      w.scale.set(r, 1, r);
      w.material.color.setHex(col);
      w.material.opacity = 0.72 * (1 - ph) * (1 - ph);
    }

    // Звезда: масштаб пропорционален дистанции ДО КАМЕРЫ — на экране размер
    // остаётся тем же. Нижний предел не даёт ей раздуться вблизи.
    this.star.position.set(0, 30 + puls * 1.2, 0);
    const dx = ev.x - camera.position.x, dy = 30 - camera.position.y, dz = ev.z - camera.position.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const s = Math.max(3.4, dist * 0.058) * (1 + puls * 0.12);
    this.star.scale.set(s, s, 1);
    this.star.material.color.setHex(col);
  }

  dispose() {
    this.scene.remove(this.group);
    for (const m of [this.core, this.halo, this.pool, ...this.waves, this.star]) {
      m.material.dispose();
    }
    this.core.geometry.dispose();
    this.halo.geometry.dispose();
    this.pool.geometry.dispose();
    this.ringGeo.dispose();
  }
}

/**
 * Скрытые цели вокруг игрока: держим постоянную плотность,
 * ушедшие за DESPAWN заменяем новыми впереди.
 *
 * У каждой точки есть КЛАСС (см. data/treasure.js) — он красит луч. Белые и
 * зелёные видно только в радиусе детектора: это его работа, ради неё его и
 * покупают. Синие и выше светят через весь пляж — редкая находка должна звать
 * к себе сама, а лопата решает, дадут ли её выкопать.
 */
export class Detector {
  constructor(scene) {
    this.scene = scene;
    this.targets = [];
    this.shovelIdx = 0;
    this.radius = DETECTORS[0].radius;
    this.maxTargets = DETECTORS[0].targets;
    this.beepT = 0;
    this.nearest = null;
    this.nearDist = 999;
    this.event = null;          // объявленный клад, живёт по своим правилам

    // визуал: кольцо радиуса под катушкой
    const ringGeo = new THREE.RingGeometry(0.86, 1, 40);
    ringGeo.rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.34, depthWrite: false,
    }));
    this.ring.renderOrder = 4;
    scene.add(this.ring);

    /**
     * ЛУЧИ И ПЯТНА. Расширяются кверху и растворяются — сплошной столб
     * засвечивал персонажа целиком и выглядел как ошибка рендера.
     *
     * СМЕШЕНИЕ ОБЫЧНОЕ, НЕ АДДИТИВНОЕ. Аддитивное только ПРИБАВЛЯЕТ к фону, а
     * фон здесь — песок яркостью 0.87 из 1. Зелёный клад прибавлял к почти
     * белому почти белое и получался белым; синий, фиолетовый, оранжевый — тоже.
     * Класс клада переставал читаться вовсе, а он тут главное: по цвету игрок
     * решает, бежать или копать дальше. Обычное смешение подмешивает цвет В
     * фон, то есть гасит лишние каналы, — и зелёный наконец зелёный.
     *
     * Плата за это — луч не «светится», а «красит». Свечение возвращает форма:
     * непрозрачное основание, растворяющаяся вершина и яркая кромка у пятна.
     */
    const beamGeo = new THREE.CylinderGeometry(1.05, 0.34, 1, 14, 1, true);
    beamGeo.translate(0, 0.5, 0);
    this.beamGeo = beamGeo;
    const poolGeo = new THREE.PlaneGeometry(1, 1);
    poolGeo.rotateX(-Math.PI / 2);
    this.poolGeo = poolGeo;
    this.beams = [];
    this.pools = [];
    for (let i = 0; i < BEAMS; i++) {
      const m = new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({
        color: 0xffffff, map: beamFade(), transparent: true, opacity: 0, depthWrite: false,
        side: THREE.DoubleSide,
      }));
      m.renderOrder = 5;
      m.visible = false;
      scene.add(m);
      this.beams.push(m);

      const p = new THREE.Mesh(poolGeo, new THREE.MeshBasicMaterial({
        color: 0xffffff, map: poolFade(), transparent: true, opacity: 0, depthWrite: false,
      }));
      p.renderOrder = 4;
      p.visible = false;
      scene.add(p);
      this.pools.push(p);
    }

    const hotGeo = new THREE.RingGeometry(0.7, 1.0, 32);
    hotGeo.rotateX(-Math.PI / 2);
    this.hot = new THREE.Mesh(hotGeo, new THREE.MeshBasicMaterial({
      color: 0x8dff6a, transparent: true, opacity: 0, depthWrite: false,
    }));
    this.hot.renderOrder = 6;
    scene.add(this.hot);
    this._c = new THREE.Color();
    this.beacon = new EventBeacon(scene);
    // Слоты для отбора лучей. Заводятся один раз: раньше на каждом кадре
    // собирался массив из двух-трёх десятков объектов и сортировался с
    // замыканием — полторы тысячи объектов в секунду на пустом месте.
    this._lit = [];
    for (let i = 0; i < BEAMS; i++) this._lit.push({ g: null, tier: null, d: 0, far: false, w: 0 });
    this._litN = 0;

    this.visible = true;
  }

  setGear(idx) {
    const d = DETECTORS[idx];
    this.radius = d.radius;
    this.maxTargets = d.targets;
  }

  /** От лопаты зависит, какие классы вообще подмешиваются в выдачу */
  setShovel(idx) { this.shovelIdx = idx; }

  setVisible(v) {
    this.visible = v;
    this.ring.visible = v;
    this.hot.visible = v;
    if (!v) this._hideBeams();
  }

  reset() {
    this.targets.length = 0;
    this.event = null;
    this._hideBeams();
  }

  _hideBeams() {
    for (const b of this.beams) b.visible = false;
    for (const p of this.pools) p.visible = false;
    this.beacon.hide();
  }

  /** Объявить клад по событию. Живёт вне обычной плотности целей. */
  spawnEvent(x, z, tier, life) {
    this.event = {
      x, z, tier, seed: (Math.random() * 1e6) | 0,
      event: true, life, age: 0, claimedBy: null,
    };
    this.targets.push(this.event);
    return this.event;
  }

  clearEvent() {
    if (!this.event) return;
    const i = this.targets.indexOf(this.event);
    if (i >= 0) this.targets.splice(i, 1);
    this.event = null;
  }

  /** canPlace(x,z) — можно ли зарыть находку в этой точке */
  update(dt, player, canPlace, rng, audio, camera) {
    const px = player.pos.x, pz = player.pos.z;

    // удалить далёкие (событие живёт по своему таймеру и не выгружается)
    for (let i = this.targets.length - 1; i >= 0; i--) {
      const t = this.targets[i];
      if (t.event) continue;
      if (Math.hypot(t.x - px, t.z - pz) > DESPAWN) this.targets.splice(i, 1);
    }
    // добавить новые
    let guard = 0;
    while (this.targets.length - (this.event ? 1 : 0) < this.maxTargets && guard++ < 60) {
      const a = rng() * Math.PI * 2;
      const r = SPAWN_MIN + rng() * (SPAWN_MAX - SPAWN_MIN);
      const x = px + Math.cos(a) * r;
      const z = pz + Math.sin(a) * r;
      if (!canPlace(x, z)) continue;
      this.targets.push({ x, z, seed: (rng() * 1e6) | 0, tier: rollTier(this.shovelIdx, rng) });
    }

    // Ближайшая цель. Занятые (их уже копает сосед) не в счёт: два человека на
    // одной яме — это спор, а не находка.
    let best = null, bd = 1e9;
    for (const t of this.targets) {
      if (t.claimedBy && t.claimedBy !== 'player') continue;
      const d = Math.hypot(t.x - px, t.z - pz);
      if (d < bd) { bd = d; best = t; }
    }
    this.nearest = best;
    this.nearDist = bd;

    if (!this.visible) return;

    // кольцо под катушкой (чуть впереди игрока)
    const fx = Math.sin(player.group.rotation.y);
    const fz = Math.cos(player.group.rotation.y);
    this.ring.position.set(px + fx * 1.25, 0.06, pz + fz * 1.25);
    const inRange = best && bd <= this.radius;
    const closeness = inRange ? 1 - bd / this.radius : 0;

    this.ring.scale.setScalar(1.55 + Math.sin(performance.now() * 0.004) * 0.03);
    this.ring.material.color.setHex(inRange ? (best.tier ? best.tier.color : 0x8dff6a) : 0xffffff);
    this.ring.material.opacity = inRange ? 0.34 + closeness * 0.4 : 0.24;

    this._updateBeams(dt, px, pz);
    // Объявленный клад из общего пула лучей исключён (см. _updateBeams) — им
    // занимается маяк, и один слот пула остаётся свободен для обычной цели.
    this.beacon.update(dt, camera ? this.event : null, camera);

    // Кольцо под ближайшей целью — та самая, которую выкопает лопата.
    // Цвет ВСЕГДА класса клада: прежний жёлтый «можно копать» перебивал его
    // ровно в тот момент, когда игрок и смотрит на цель. Готовность показываем
    // яркостью и частотой пульса — они не спорят с цветом.
    if (inRange) {
      const ready = bd < DIG_RANGE;
      const t = performance.now() * 0.001;
      this.hot.position.set(best.x, 0.08, best.z);
      this.hot.scale.setScalar(ready
        ? 1.06 + Math.sin(t * 11) * 0.09
        : 1.0 + Math.sin(t * 8) * 0.12);
      this.hot.material.opacity = ready ? 0.92 : 0.25 + closeness * 0.35;
      this._c.setHex(best.tier ? best.tier.color : 0x8dff6a);
      // у самой ямы кольцо подсвечивается к белому — не меняя оттенка
      if (ready) this._c.lerp(WHITE, 0.28);
      this.hot.material.color.copy(this._c);
    } else {
      this.hot.material.opacity = 0;
    }

    // бипы
    if (inRange && audio) {
      this.beepT -= dt;
      if (this.beepT <= 0) {
        this.beepT = 0.85 - closeness * 0.72;
        audio.beep(closeness);
      }
    } else {
      this.beepT = 0;
    }
  }

  /**
   * Раскладка лучей по пулу. Сортируем по важности: сначала редкие, потом
   * ближние — если целей больше, чем лучей, гаснут заведомо второстепенные, а
   * не случайные. Объявленный клад тут не участвует: у него отдельный маяк.
   */
  /**
   * Вставка в отсортированный список слотов без единого выделения памяти.
   * Слотов десять, целей — десятки: вставка дешевле общей сортировки.
   */
  _litPut(g, tier, d, w) {
    const a = this._lit, cap = a.length;
    const n = this._litN;
    if (n === cap && w <= a[cap - 1].w) return;
    let i = n < cap ? n : cap - 1;
    while (i > 0 && a[i - 1].w < w) {
      const dst = a[i], src = a[i - 1];
      dst.g = src.g; dst.tier = src.tier; dst.d = src.d; dst.far = src.far; dst.w = src.w;
      i--;
    }
    const s = a[i];
    s.g = g; s.tier = tier; s.d = d; s.far = !!tier.far; s.w = w;
    if (n < cap) this._litN = n + 1;
  }

  _updateBeams(dt, px, pz) {
    const t = performance.now() * 0.001;
    this._litN = 0;
    for (const g of this.targets) {
      if (g.event) continue;                      // у объявленного клада свой маяк
      const tier = g.tier || TIERS[0];
      const d = Math.hypot(g.x - px, g.z - pz);
      if (!tier.far && d > this.radius) continue; // рядовой клад — работа детектора
      this._litPut(g, tier, d, tier.i * 10 - d * 0.01);
    }
    for (let i = 0; i < this.beams.length; i++) {
      const m = this.beams[i];
      const p = this.pools[i];
      const e = i < this._litN ? this._lit[i] : null;
      if (!e) { m.visible = false; p.visible = false; continue; }
      const near = Math.max(0, 1 - e.d / Math.max(1, this.radius));
      // дальние лучи держим ровными и высокими, ближние — «дышат» от подхода
      const h = e.far ? 17 + Math.sin(t * 2 + i) * 1.5 : 4.5 + near * 9;
      const w = e.far ? 0.62 : 0.60 + near * 0.5;
      m.visible = true;
      m.position.set(e.g.x, 0.05, e.g.z);
      m.rotation.y += dt * (e.far ? 0.9 : 0.5);
      m.scale.set(w, h, w);
      m.material.color.setHex(e.tier.color);
      // Прозрачность считается на ОДНУ стенку, а видно их две (DoubleSide):
      // итоговая доля цвета = 1−(1−a)², то есть 0.34 на стенке даёт 0.56 в
      // кадре. Ниже 0.4 оттенок на светлом песке уже не различить.
      m.material.opacity = e.far ? 0.34 : 0.24 + near * 0.18;

      /**
       * Пятно на песке — главный носитель цвета класса.
       *
       * Доля цвета в кадре доходит до 0.6 в середине и 0.78 по кромке. Это не
       * «поярче на глаз»: при 0.5 ближайшая пара классов (оранжевый и красный)
       * расходилась на светлом песке всего на 26 единиц из 255 — их путали.
       * При 0.78 расходится на 46, и это худшая пара из пятнадцати.
       */
      const pw = e.far ? 2.7 : 1.7 + near * 1.0;
      p.visible = true;
      p.position.set(e.g.x, 0.045, e.g.z);
      p.scale.set(pw, 1, pw);
      p.material.color.setHex(e.tier.color);
      p.material.opacity = e.far ? 0.78 : 0.48 + near * 0.30;
    }
  }

  canDig() {
    return this.nearest && this.nearDist <= DIG_RANGE;
  }

  consumeTarget() {
    const t = this.nearest;
    const i = this.targets.indexOf(t);
    if (i >= 0) this.targets.splice(i, 1);
    if (t && t.event) this.event = null;
    this.nearest = null;
    this.nearDist = 999;
    return t;
  }

  dispose() {
    this.beacon.dispose();
    [this.ring, this.hot, ...this.beams, ...this.pools].forEach((m) => {
      this.scene.remove(m);
      if (m.material) m.material.dispose();
    });
    this.beamGeo.dispose();
    this.poolGeo.dispose();
    this.ring.geometry.dispose();
    this.hot.geometry.dispose();
  }
}
